import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { HouseMeta } from '../types';
import {
  EDITABLE_TYPES,
  endFixtureDrag,
  getFixtureState,
  loadFixtures,
  selectFixtureGroup,
  startFixtureDrag,
  useFixtureState,
  type WallFixture,
} from '../lib/wallFixtures';

export type WallFacing = '+x' | '-x' | '+z' | '-z';

export type FixtureType =
  | 'socket'       // French Type-E 2P+T wall socket (low, high/counter, or appliance)
  | 'rj45'         // Ethernet Cat7 / Fibre RJ45 outlet ('T' on plan)
  | 'switch'       // Light rocker switch (Legrand Céliane/Dooxie style)
  | 'shutter'      // Roller-shutter (volet roulant) up/down rocker switch ('↕' on plan)
  | 'ext_socket'   // Exterior IP55 anthracite weatherproof socket
  | 'tap';         // Exterior frost-free water tap (RP — robinet de puisage)

export interface ElectricalFixtureSpec {
  /** Exact wall surface coordinate X (before proud offset) in House 9 local coords. */
  x: number;
  /** Center height Y in meters above floor. */
  y: number;
  /** Exact wall surface coordinate Z (before proud offset) in House 9 local coords. */
  z: number;
  /** Outward normal direction of the wall face the fixture is mounted on. */
  facing: WallFacing;
  /** Fixture visual type. */
  type: FixtureType;
  /** Plan group (one addRow call = one multi-gang plate row that moves as one), e.g. "p12". */
  group?: string;
  /** Position inside its group, 0 = first plate. */
  gang?: number;
}

/**
 * House 9 wall face coordinates (EXE-3 Plan RDC, vector-measured; see data/site/house9.json):
 * - Main exterior: outer faces X = ±4.895, Z = ±7.12; inner plaster faces X = ±4.453, Z = ±6.679 (+4 mm liner)
 * - Wood panelling ("parement intérieur bois", 3 cm proud): living south wall, Suite south & west walls
 * - Atelier: outer -X face -11.575; inner OSB faces X = -11.223 / -4.911, Z = -6.849 / -2.341
 * - Partitions: 7.2 cm, except the 31.8 cm living/sleeping wall (z -0.843 .. -0.525)
 */
const W = {
  // Main house inner plasterboard liner faces
  MAIN_W_IN: -4.449,
  MAIN_E_IN: 4.449,
  MAIN_N_IN: -6.675,
  MAIN_S_IN: 6.675,
  // Main house outer exterior faces
  MAIN_W_OUT: -4.895,
  MAIN_E_OUT: 4.895,
  MAIN_N_OUT: -7.12,
  MAIN_S_OUT: 7.12,
  // Wood accent walls
  TV_WOOD_Z: -0.873,
  SUITE_S_WOOD_Z: 6.649,
  SUITE_W_WOOD_X: 1.483,
  // Atelier interior OSB faces
  AT_W_IN: -11.223,
  AT_E_IN: -4.911,
  AT_N_IN: -6.849,
  AT_S_IN: -2.341,
  // Atelier exterior faces
  AT_W_OUT: -11.575,
  AT_S_OUT: -2.07,
  // Interior partitions (faces)
  LIVING_PART_N: -0.843,  // living/Entrée face of the thick living/sleeping wall
  LIVING_PART_S: -0.525,  // Chambre 1 / WC / Bureau face
  ENTREE_PART_N: -2.703,  // kitchen face of the Entrée wall
  ENTREE_PART_S: -2.631,  // Entrée face
  POST_E: -2.257,         // living-side face of the short kitchen end wall under the beam
  CORR_W_CH: -1.453,      // x -1.417 wall, Chambre side
  CORR_W_HALL: -1.381,    // x -1.417 wall, Dégagement / SDE 1 side
  CORR_E_ROOM: 0.713,     // x 0.677 walls, Bureau / Suite side
  WC_W_HALL: -0.381,      // x -0.345 wall, Dégagement side
  BUR_W_ROOM: -0.309,     // x -0.345 wall, Bureau alcove side
  NIB_HALL_W: -0.381,     // closet alcove west cheek (x -0.345 wall), Dégagement side
  BUR_SUITE_N: 2.399,     // z 2.435 wall, Bureau side
  DEG_SDE_N: 4.072,       // z 4.108 wall, Dégagement / Suite-corner side
} as const;

const Y_LOW = 0.30;
const Y_HIGH = 1.08;
const Y_SWITCH = 1.10;
const Y_BEDSIDE_SW = 0.85;
const Y_SPLIT = 2.15;
const Y_EXT = 0.38;

/** Standard center-to-center spacing for side-by-side Legrand plates (82mm plate + 4mm shadow gap = zero Z-fighting). */
const GANG_STEP = 0.086;

/** Helper to append a horizontal row of fixtures along a wall. */
function addRow(
  out: ElectricalFixtureSpec[],
  wallCoord: number,
  startAlong: number,
  y: number,
  facing: WallFacing,
  types: FixtureType[],
  step = GANG_STEP
) {
  const isXWall = facing === '+x' || facing === '-x';
  const group = `p${planGroupSeq++}`;
  for (let i = 0; i < types.length; i++) {
    const along = startAlong + i * step;
    out.push({
      x: isXWall ? wallCoord : along,
      y,
      z: isXWall ? along : wallCoord,
      facing,
      type: types[i],
      group,
      gang: i,
    });
  }
}

/** Running group number while the plan list is built (reset at the start of buildHouse9ElectricalFixtures). */
let planGroupSeq = 0;

/**
 * Complete House 9 electrical fixture manifest mapped 1:1 from
 * `protected-assets/overlays/house9-electrical.png` ("Plan Electrique – Menno & Joscelyne v2").
 */
export function buildHouse9ElectricalFixtures(): {
  interior: ElectricalFixtureSpec[];
  exterior: ElectricalFixtureSpec[];
} {
  const interior: ElectricalFixtureSpec[] = [];
  const exterior: ElectricalFixtureSpec[] = [];
  planGroupSeq = 0;

  // =========================================================================
  // 1. ATELIER ISOLÉ
  // =========================================================================
  addRow(interior, W.AT_W_IN, -6.35, Y_LOW, '+x', ['socket', 'socket']);
  addRow(interior, W.AT_W_IN, -4.60, Y_HIGH, '+x', ['socket', 'socket']);
  addRow(interior, W.AT_W_IN, -2.90, Y_LOW, '+x', ['socket', 'socket']);
  // North wall: west of the rear door (door x -7.295 .. -6.395), Adoucisseur + ECS east of it
  addRow(interior, W.AT_N_IN, -7.78, Y_LOW, '+z', ['socket', 'socket']);
  addRow(interior, W.AT_N_IN, -7.45, Y_SWITCH, '+z', ['switch']);
  addRow(interior, W.AT_N_IN, -5.80, Y_LOW, '+z', ['socket']);
  addRow(interior, W.AT_N_IN, -5.80, Y_HIGH, '+z', ['socket']);
  // East (house) wall: switch south of the kitchen door (z -5.829 .. -4.849), utility run (IKEA #17/#18 + L-L + S-L)
  addRow(interior, W.AT_E_IN, -4.76, Y_SWITCH, '-x', ['switch']);
  addRow(interior, W.AT_E_IN, -4.55, Y_HIGH, '-x', ['socket', 'socket']); // above IKEA #17, clear of the #18 tap
  addRow(interior, W.AT_E_IN, -3.24, Y_LOW, '-x', ['socket']); // L-L
  addRow(interior, W.AT_E_IN, -2.64, Y_LOW, '-x', ['socket']); // S-L
  addRow(interior, W.AT_E_IN, -2.80, Y_HIGH, '-x', ['socket', 'socket']);
  // South wall: garage door switch + fibre arrival ('T')
  addRow(interior, W.AT_S_IN, -7.75, Y_SWITCH, '-z', ['switch']);
  addRow(interior, W.AT_S_IN, -6.70, Y_HIGH, '-z', ['rj45']);

  // =========================================================================
  // 2. KITCHEN (IKEA MASTER DESIGN FINAL)
  // =========================================================================
  // North wall: VMC (cabinet x -4.453..-3.253), Four 2x (column -3.253..-2.653), shutter switch west of the
  // window (Plan Electrique window x -2.083 .. -0.203), Quooker under the sink, 2x counter sockets east of that window.
  // Since 18/12 the sink window sits at x -1.518 .. 0.282 (left pane over the sink): the counter sockets at x -0.155,
  // y 1.08 now fall just under its sill (1.10). Open question for Menno/electrician; seed left as Plan Electrique.
  addRow(interior, W.MAIN_N_IN, -3.80, Y_HIGH, '+z', ['socket']);
  addRow(interior, W.MAIN_N_IN, -3.80, 2.10, '+z', ['socket']);
  addRow(interior, W.MAIN_N_IN, -3.06, Y_LOW, '+z', ['socket', 'socket']);
  addRow(interior, W.MAIN_N_IN, -3.06, Y_HIGH, '+z', ['socket', 'socket']);
  addRow(interior, W.MAIN_N_IN, -2.32, Y_SWITCH, '+z', ['shutter']);
  addRow(interior, W.MAIN_N_IN, -1.05, Y_LOW, '+z', ['socket']); // Quooker under the sink
  addRow(interior, W.MAIN_N_IN, -0.155, Y_HIGH, '+z', ['socket', 'socket']);
  // Kitchen light switch on the kitchen end wall (living side), where you walk into the kitchen; the 7 cm between the
  // Atelier door jamb (z -4.849) and the fridge column (z -4.778) is too narrow for a plate.
  addRow(interior, W.POST_E, -2.645, Y_SWITCH, '+x', ['switch']);
  // West wall: fridge socket behind the column, 2x counter sockets above base #4 (under wall unit #16 at 1.52 m)
  addRow(interior, W.MAIN_W_IN, -4.48, Y_LOW, '+x', ['socket']); // Frigo
  addRow(interior, W.MAIN_W_IN, -3.92, Y_HIGH, '+x', ['socket', 'socket']);
  // Kitchen face of the Entrée wall: 2x counter sockets at each end of the L (under wall units at 1.52 m)
  addRow(interior, W.ENTREE_PART_N, -4.30, Y_HIGH, '-z', ['socket', 'socket']);
  addRow(interior, W.ENTREE_PART_N, -2.58, Y_HIGH, '-z', ['socket', 'socket']);
  // AC split on the kitchen end wall: its socket just below the unit
  addRow(interior, W.POST_E, -2.862, 1.90, '+x', ['socket']); // just below the split (unit 2.04 .. 2.32 m)

  // =========================================================================
  // 3. ENTRÉE (PAX covers the Entrée wall x -4.453 .. -2.453)
  // =========================================================================
  // Entry switches on the latch side of the front door (door z -1.903 .. -0.923, hinge at -0.923): only 12.8 cm
  // between the PAX (z -2.031) and the door jamb, so the two switches are stacked vertically
  addRow(interior, W.MAIN_W_IN, -1.986, Y_SWITCH, '+x', ['switch']);
  addRow(interior, W.MAIN_W_IN, -1.986, Y_SWITCH + 0.09, '+x', ['switch']);
  // 2x high sockets on the south wall (Entrée face of the thick partition)
  addRow(interior, W.LIVING_PART_N, -3.60, Y_HIGH, '-z', ['socket', 'socket']);

  // =========================================================================
  // 4. PIÈCE DE VIE — LIVING / DINING
  // =========================================================================
  // South wall west of the pocket door (pocket x -2.13 .. -1.302): living switches + switch bank
  addRow(interior, W.LIVING_PART_N, -2.18, Y_SWITCH, '-z', ['switch', 'switch', 'switch']);
  addRow(interior, W.LIVING_PART_N, -1.78, Y_SWITCH, '-z', ['switch', 'switch', 'switch', 'switch']);
  // North wall between peninsula (x <= 0.035) and slider (1.513 .. 3.393), and east of the slider
  addRow(interior, W.MAIN_N_IN, 0.72, Y_LOW, '+z', ['socket', 'socket']);
  addRow(interior, W.MAIN_N_IN, 1.36, Y_SWITCH, '+z', ['shutter']);
  addRow(interior, W.MAIN_N_IN, 3.52, Y_SWITCH, '+z', ['switch', 'switch']);
  addRow(interior, W.MAIN_N_IN, 3.74, Y_SWITCH, '+z', ['shutter', 'shutter', 'shutter']);
  addRow(interior, W.MAIN_N_IN, 4.24, Y_LOW, '+z', ['socket', 'socket']);
  // East wall south of the 4.28 m bay (bay z -5.963 .. -1.683; wall ends at -0.843)
  addRow(interior, W.MAIN_E_IN, -1.52, Y_SWITCH, '-x', ['switch', 'switch']);
  addRow(interior, W.MAIN_E_IN, -1.10, Y_LOW, '-x', ['socket', 'socket']);
  // Wood TV wall: high socket east of the stove fire wall + 2x3 TV media cluster
  addRow(interior, W.TV_WOOD_Z, 0.04, Y_HIGH, '-z', ['socket']);
  addRow(interior, W.TV_WOOD_Z, 2.12, Y_LOW, '-z', ['socket', 'rj45', 'socket']);
  addRow(interior, W.TV_WOOD_Z, 2.12, Y_LOW + 0.09, '-z', ['socket', 'socket', 'socket']);

  // =========================================================================
  // 5. WC — switch on the Dégagement side, latch side of the WC door (z 0.284 .. 1.114, hinge at 1.114)
  // =========================================================================
  addRow(interior, W.WC_W_HALL, 0.18, Y_SWITCH, '-x', ['switch']);

  // =========================================================================
  // 6. BUREAU
  // =========================================================================
  addRow(interior, W.LIVING_PART_S, 1.28, Y_LOW, '+z', ['socket', 'socket']);
  addRow(interior, W.LIVING_PART_S, 1.32, Y_SWITCH, '+z', ['switch']);
  addRow(interior, W.LIVING_PART_S, 2.64, Y_LOW, '+z', ['socket', 'socket']);
  addRow(interior, W.LIVING_PART_S, 4.14, Y_LOW, '+z', ['rj45', 'socket']);
  addRow(interior, W.LIVING_PART_S, 4.14, Y_LOW + 0.09, '+z', ['socket', 'socket']);
  // East wall: shutter switch south of the French door (z 0.097 .. 1.777)
  addRow(interior, W.MAIN_E_IN, 1.94, Y_SWITCH, '-x', ['shutter']);
  // South wall: RJ45 + 2x low behind the desk
  addRow(interior, W.BUR_SUITE_N, 3.12, Y_LOW, '-z', ['rj45', 'socket', 'socket']);
  // Alcove west wall: light switch on the latch side of the Bureau door (z 1.47 .. 2.30, hinge at 2.30)
  addRow(interior, W.BUR_W_ROOM, 1.36, Y_SWITCH, '+x', ['switch']);
  // AC split above the Bureau door (alcove wall x -0.309, z 1.475 .. 2.295): socket just north of it,
  // above the light switch
  addRow(interior, W.BUR_W_ROOM, 1.36, Y_SPLIT, '+x', ['socket']);

  // =========================================================================
  // 7. CHAMBRE 1
  // =========================================================================
  addRow(interior, W.LIVING_PART_S, -4.18, Y_LOW, '+z', ['socket', 'socket']);
  addRow(interior, W.LIVING_PART_S, -3.96, Y_BEDSIDE_SW, '+z', ['switch']);
  addRow(interior, W.LIVING_PART_S, -2.06, Y_LOW, '+z', ['socket', 'socket']);
  // West wall: convector outlet + shutter switch north of the window (z 0.96 .. 2.24); PAX covers z >= 2.398
  addRow(interior, W.MAIN_W_IN, 0.40, Y_LOW, '+x', ['socket']);
  addRow(interior, W.MAIN_W_IN, 0.80, Y_SWITCH, '+x', ['shutter']);
  // Corridor wall: light switch on the latch side of the door (z 2.098 .. 2.928, hinge at 2.928) + sockets/RJ45
  addRow(interior, W.CORR_W_CH, 1.99, Y_SWITCH, '-x', ['switch']);
  addRow(interior, W.CORR_W_CH, 1.12, Y_LOW, '-x', ['socket', 'socket', 'rj45', 'socket']);

  // =========================================================================
  // 8. DÉGAGEMENT
  // =========================================================================
  addRow(interior, W.NIB_HALL_W, 2.66, Y_HIGH, '-x', ['socket']);
  addRow(interior, W.NIB_HALL_W, 2.76, Y_SWITCH, '-x', ['switch']);
  // SDE 1 north wall: switch on the latch side of the SDE door (x -0.67 .. 0.16, hinge at 0.16)
  addRow(interior, W.DEG_SDE_N, -0.78, Y_SWITCH, '-z', ['switch']);

  // =========================================================================
  // 9. CHAMBRE 2
  // =========================================================================
  addRow(interior, W.MAIN_S_IN, -4.18, Y_LOW, '-z', ['socket', 'socket']);
  addRow(interior, W.MAIN_S_IN, -3.96, Y_BEDSIDE_SW, '-z', ['switch']);
  addRow(interior, W.MAIN_S_IN, -2.06, Y_LOW, '-z', ['socket', 'socket']);
  // West wall: shutter switch north of the window (z 3.835 .. 5.115; PAX ends at 3.68) + convector south of it
  addRow(interior, W.MAIN_W_IN, 3.74, Y_SWITCH, '+x', ['shutter']);
  addRow(interior, W.MAIN_W_IN, 5.40, Y_LOW, '+x', ['socket']);
  // Corridor wall: switch on the latch side of the door (z 3.171 .. 4.001, hinge at 3.171) + sockets/RJ45
  addRow(interior, W.CORR_W_CH, 4.10, Y_SWITCH, '-x', ['switch']);
  addRow(interior, W.CORR_W_CH, 4.54, Y_LOW, '-x', ['socket', 'socket', 'rj45', 'socket']);

  // =========================================================================
  // 10. SDE 1 — west vanity wall (vanity z 4.144 .. 5.544), towel-heater outlet below the heater
  // =========================================================================
  addRow(interior, W.CORR_W_HALL, 4.42, Y_HIGH, '+x', ['socket', 'socket']);
  addRow(interior, W.CORR_W_HALL, 4.64, Y_SWITCH, '+x', ['switch', 'switch']);
  addRow(interior, W.CORR_W_HALL, 5.75, Y_HIGH, '+x', ['socket']);
  addRow(interior, W.CORR_W_HALL, 6.26, Y_LOW, '+x', ['socket']); // Sèche-serviette

  // =========================================================================
  // 11. SUITE PARENTALE
  // =========================================================================
  // West wall (x 0.713, z 2.471 .. 3.187): AC split socket north of the split / door, clear of the PAX
  addRow(interior, W.CORR_E_ROOM, 3.14, Y_SPLIT, '+x', ['socket']);
  // Light switch on the latch side of the door (door z 3.187 .. 4.017, hinge at 3.187): SDE north wall corner
  addRow(interior, W.DEG_SDE_N, 0.85, Y_SWITCH, '-z', ['switch']);
  // Wood-panelled SDE wall: 2x low sockets
  addRow(interior, W.SUITE_W_WOOD_X, 4.46, Y_LOW, '+x', ['socket', 'socket']);
  // East wall: shutter switch south of the French door (z 3.185 .. 4.865)
  addRow(interior, W.MAIN_E_IN, 5.04, Y_SWITCH, '-x', ['shutter']);
  // Wood headboard wall (bed x 2.153 .. 3.753): bedside clusters
  addRow(interior, W.SUITE_S_WOOD_Z, 1.62, Y_LOW, '-z', ['rj45', 'socket', 'socket']);
  addRow(interior, W.SUITE_S_WOOD_Z, 1.79, Y_LOW + 0.09, '-z', ['socket']);
  addRow(interior, W.SUITE_S_WOOD_Z, 1.98, Y_BEDSIDE_SW, '-z', ['switch']);
  addRow(interior, W.SUITE_S_WOOD_Z, 3.92, Y_BEDSIDE_SW, '-z', ['switch']);
  addRow(interior, W.SUITE_S_WOOD_Z, 4.04, Y_LOW, '-z', ['socket', 'socket']);

  // =========================================================================
  // 12. EXTERIOR IP55 SOCKETS
  // =========================================================================
  addRow(exterior, W.AT_S_OUT, -6.78, Y_EXT, '+z', ['ext_socket', 'ext_socket'], 0.098);
  addRow(exterior, W.MAIN_N_OUT, -3.76, Y_EXT, '-z', ['ext_socket', 'ext_socket'], 0.098);
  addRow(exterior, W.AT_W_OUT, -4.52, 0.48, '-x', ['ext_socket']);
  addRow(exterior, W.AT_W_OUT, -3.57, 0.48, '-x', ['ext_socket']);
  addRow(exterior, W.AT_W_OUT, -2.62, 0.48, '-x', ['ext_socket']);
  addRow(exterior, W.MAIN_E_OUT, -6.30, Y_EXT, '+x', ['ext_socket', 'ext_socket'], 0.098);
  addRow(exterior, W.MAIN_E_OUT, -1.25, Y_EXT, '+x', ['ext_socket', 'ext_socket'], 0.098);
  addRow(exterior, W.MAIN_E_OUT, 2.14, Y_EXT, '+x', ['ext_socket']);
  addRow(exterior, W.MAIN_E_OUT, 2.74, Y_EXT, '+x', ['ext_socket']);

  // =========================================================================
  // 13. EXTERIOR FROST-FREE WATER TAPS (RP — blue arrows on Plan Electrique v2)
  // =========================================================================
  addRow(exterior, W.MAIN_N_OUT, -4.08, 0.50, '-z', ['tap']); // north facade, beside the 2 exterior sockets
  addRow(exterior, W.AT_S_OUT, -6.36, 0.50, '+z', ['tap']); // atelier front, near the driveway
  addRow(exterior, W.MAIN_E_OUT, 3.00, 0.50, '+x', ['tap']); // east facade, between Bureau and Suite French doors

  return { interior, exterior };
}

function facingToRotY(facing: WallFacing): number {
  if (facing === '+x') return Math.PI / 2;
  if (facing === '-x') return -Math.PI / 2;
  if (facing === '-z') return Math.PI;
  return 0;
}

function offsetFromWall(
  f: { x: number; y: number; z: number; facing: WallFacing },
  dist: number
): [number, number, number] {
  if (f.facing === '+x') return [f.x + dist, f.y, f.z];
  if (f.facing === '-x') return [f.x - dist, f.y, f.z];
  if (f.facing === '+z') return [f.x, f.y, f.z + dist];
  return [f.x, f.y, f.z - dist];
}

interface Props {
  house: HouseMeta;
  /** When true, skip interior wall plates (e.g. distant/exterior-only view) and keep only exterior fixtures + EV charger. */
  exteriorOnly?: boolean;
}

/** Built-in Plan Electrique list as plates (used until /api/fixtures answers, or if it fails). */
function builtInPlates(houseId: number): WallFixture[] {
  if (houseId !== 9) return [];
  const { interior, exterior } = buildHouse9ElectricalFixtures();
  return [...interior, ...exterior].map((f, i) => ({
    id: -1 - i,
    homeId: 9,
    groupId: f.group ?? `p${i}`,
    gangIdx: f.gang ?? 0,
    type: f.type,
    x: f.x,
    y: f.y,
    z: f.z,
    facing: f.facing,
    planKey: `${f.group}:${f.gang}`,
  }));
}

const isExteriorType = (t: FixtureType) => t === 'ext_socket' || t === 'tap';

/**
 * Renders realistic, low-draw-call French Legrand-style electrical fixtures
 * (Type-E wall sockets with ground pins, RJ45/fibre outlets, light switches,
 * roller-shutter switches, exterior IP55 weatherproof sockets, taps, and House 9's 22 kW EV wallbox)
 * from the editable per-house list (src/lib/wallFixtures.ts), using THREE.InstancedMesh (~6 draw calls).
 * In "Edit sockets & taps" mode, sockets, IP55 sockets and taps can be selected and dragged along the walls.
 */
export function ElectricalFixtures3D({ house, exteriorOnly = false }: Props) {
  const stored = useFixtureState((s) => s.byHome[house.id]?.fixtures);
  const editing = useFixtureState((s) => s.editHomeId === house.id);
  const selectedGroupId = useFixtureState((s) => (s.editHomeId === house.id ? s.selectedGroupId : null));
  const preview = useFixtureState((s) => (s.editHomeId === house.id ? s.preview : null));

  useEffect(() => {
    void loadFixtures(house.id);
    // Unmounted mid-drag (house hidden, view change): never leave the camera locked.
    return () => {
      if (getFixtureState().dragging && getFixtureState().editHomeId === house.id) selectFixtureGroup(null);
    };
  }, [house.id]);

  const builtIn = useMemo(() => builtInPlates(house.id), [house.id]);
  const plates: WallFixture[] = useMemo(() => {
    const base = stored ?? builtIn;
    if (!preview || !selectedGroupId) return base;
    // Live drag preview: draw the selected group at its preview spot.
    const group = base.filter((f) => f.groupId === selectedGroupId).sort((a, b) => a.gangIdx - b.gangIdx);
    const moved = new Map(group.map((f, i) => [f.id, preview[i] ?? f]));
    return base.map((f) => {
      const p = moved.get(f.id);
      return p ? { ...f, x: p.x, y: p.y, z: p.z, facing: p.facing } : f;
    });
  }, [stored, builtIn, preview, selectedGroupId]);

  const buckets = useMemo(() => {
    const interior = plates.filter((f) => !isExteriorType(f.type));
    return {
      allInterior: interior,
      sockets: interior.filter((f) => f.type === 'socket'),
      switches: interior.filter((f) => f.type === 'switch'),
      shutters: interior.filter((f) => f.type === 'shutter'),
      rj45s: interior.filter((f) => f.type === 'rj45'),
      exterior: plates.filter((f) => f.type === 'ext_socket'),
      taps: plates.filter((f) => f.type === 'tap'),
    };
  }, [plates]);

  // Shared lightweight geometries & materials (disposed cleanly on unmount)
  const resources = useMemo(() => {
    // 1. Legrand Céliane/Dooxie bevelled white faceplate (82mm × 82mm × 10mm)
    const plateGeom = new THREE.BoxGeometry(0.082, 0.082, 0.010);
    // 2. French Type-E recessed socket well (42mm diameter circular well)
    const wellGeom = new THREE.CylinderGeometry(0.021, 0.021, 0.004, 14);
    wellGeom.rotateX(Math.PI / 2);
    // 3. Brass French Type-E earth/ground pin protruding at top of socket well
    const pinGeom = new THREE.CylinderGeometry(0.0026, 0.0026, 0.010, 8);
    pinGeom.rotateX(Math.PI / 2);
    // 4. Satin-white rocker paddle for light & shutter switches
    const rockerGeom = new THREE.BoxGeometry(0.048, 0.052, 0.007);
    // 5. Dark detail insert (RJ45 jack slot / shutter center split bar)
    const detailGeom = new THREE.BoxGeometry(0.018, 0.020, 0.004);
    // 6. Exterior IP55 weatherproof anthracite housing (84mm × 94mm × 44mm)
    const extHousingGeom = new THREE.BoxGeometry(0.084, 0.094, 0.044);

    // EV 22 kW wallbox geometries
    const evBodyGeom = new THREE.BoxGeometry(0.24, 0.36, 0.12);
    const evFaceGeom = new THREE.BoxGeometry(0.20, 0.30, 0.014);
    const evLedGeom = new THREE.BoxGeometry(0.14, 0.014, 0.008);
    const evPortGeom = new THREE.CylinderGeometry(0.032, 0.032, 0.018, 16);
    evPortGeom.rotateX(Math.PI / 2);

    // Exterior frost-free water tap (RP — Robinet de puisage) geometries
    const tapFlangeGeom = new THREE.CylinderGeometry(0.036, 0.038, 0.014, 16);
    tapFlangeGeom.rotateX(Math.PI / 2);
    const tapBodyGeom = new THREE.CylinderGeometry(0.012, 0.012, 0.092, 12);
    tapBodyGeom.rotateX(Math.PI / 2);
    const tapSpoutGeom = new THREE.CylinderGeometry(0.010, 0.009, 0.056, 12);
    const tapStemGeom = new THREE.CylinderGeometry(0.008, 0.009, 0.030, 10);
    const tapHandleGeom = new THREE.BoxGeometry(0.064, 0.013, 0.020);

    const plateMat = new THREE.MeshStandardMaterial({
      color: '#f5f4ef',
      roughness: 0.36,
      metalness: 0.04,
    });
    const wellMat = new THREE.MeshStandardMaterial({
      color: '#4a4f57',
      roughness: 0.65,
      metalness: 0.1,
    });
    const pinMat = new THREE.MeshStandardMaterial({
      color: '#c8b992',
      roughness: 0.32,
      metalness: 0.78,
    });
    const rockerMat = new THREE.MeshStandardMaterial({
      color: '#fcfbf8',
      roughness: 0.30,
      metalness: 0.05,
    });
    const detailMat = new THREE.MeshStandardMaterial({
      color: '#2e333b',
      roughness: 0.55,
      metalness: 0.2,
    });
    const extMat = new THREE.MeshStandardMaterial({
      color: '#393e46',
      roughness: 0.48,
      metalness: 0.22,
    });
    const tapChromeMat = new THREE.MeshStandardMaterial({
      color: '#cfd4da',
      roughness: 0.26,
      metalness: 0.85,
    });
    const tapBrassMat = new THREE.MeshStandardMaterial({
      color: '#c4a45c',
      roughness: 0.34,
      metalness: 0.76,
    });
    const tapBlueHandleMat = new THREE.MeshStandardMaterial({
      color: '#1c6fb8',
      roughness: 0.35,
      metalness: 0.22,
    });

    return {
      geoms: [
        plateGeom,
        wellGeom,
        pinGeom,
        rockerGeom,
        detailGeom,
        extHousingGeom,
        evBodyGeom,
        evFaceGeom,
        evLedGeom,
        evPortGeom,
        tapFlangeGeom,
        tapBodyGeom,
        tapSpoutGeom,
        tapStemGeom,
        tapHandleGeom,
      ],
      mats: [
        plateMat,
        wellMat,
        pinMat,
        rockerMat,
        detailMat,
        extMat,
        tapChromeMat,
        tapBrassMat,
        tapBlueHandleMat,
      ],
      plateGeom,
      wellGeom,
      pinGeom,
      rockerGeom,
      detailGeom,
      extHousingGeom,
      evBodyGeom,
      evFaceGeom,
      evLedGeom,
      evPortGeom,
      tapFlangeGeom,
      tapBodyGeom,
      tapSpoutGeom,
      tapStemGeom,
      tapHandleGeom,
      plateMat,
      wellMat,
      pinMat,
      rockerMat,
      detailMat,
      extMat,
      tapChromeMat,
      tapBrassMat,
      tapBlueHandleMat,
    };
  }, []);

  useEffect(() => {
    return () => {
      resources.geoms.forEach((g) => g.dispose());
      resources.mats.forEach((m) => m.dispose());
    };
  }, [resources]);

  const plateRef = useRef<THREE.InstancedMesh>(null);
  const wellRef = useRef<THREE.InstancedMesh>(null);
  const pinRef = useRef<THREE.InstancedMesh>(null);
  const rockerRef = useRef<THREE.InstancedMesh>(null);
  const detailRef = useRef<THREE.InstancedMesh>(null);
  const extRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    const place = (
      mesh: THREE.InstancedMesh | null,
      list: WallFixture[],
      dist: number,
      tweak?: (d: THREE.Object3D, f: WallFixture) => void,
      start = 0
    ) => {
      if (!mesh) return start;
      list.forEach((f, i) => {
        const [px, py, pz] = offsetFromWall(f, dist);
        dummy.position.set(px, py, pz);
        dummy.rotation.set(0, facingToRotY(f.facing), 0);
        dummy.scale.set(1, 1, 1);
        tweak?.(dummy, f);
        dummy.updateMatrix();
        mesh.setMatrixAt(start + i, dummy.matrix);
      });
      return start + list.length;
    };
    const done = (mesh: THREE.InstancedMesh | null) => {
      if (!mesh) return;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    };

    if (!exteriorOnly) {
      // 1. White faceplates, proud of the wall face by 8 mm. 2. Socket wells. 3. Brass earth pins.
      place(plateRef.current, buckets.allInterior, 0.008);
      place(wellRef.current, buckets.sockets, 0.0125);
      place(pinRef.current, buckets.sockets, 0.0155, (d) => d.position.setY(d.position.y + 0.009));
      // 4. Switch & shutter rockers (light 4° tilt catches highlights)
      let n = place(rockerRef.current, buckets.switches, 0.015, (d) => d.rotateX(0.07));
      place(rockerRef.current, buckets.shutters, 0.015, (d) => d.scale.set(0.95, 1, 1), n);
      // 5. Dark details: RJ45 jacks + shutter centre bars
      n = place(detailRef.current, buckets.rj45s, 0.013);
      place(detailRef.current, buckets.shutters, 0.0185, (d) => d.scale.set(2.2, 0.24, 0.8), n);
      [plateRef, wellRef, pinRef, rockerRef, detailRef].forEach((r) => done(r.current));
    }
    // Exterior IP55 housings (half depth 0.022; back 2 mm proud of the cladding)
    place(extRef.current, buckets.exterior, 0.024);
    done(extRef.current);
  }, [buckets, exteriorOnly]);

  const rockerCount = buckets.switches.length + buckets.shutters.length;
  const detailCount = buckets.rj45s.length + buckets.shutters.length;
  // Instance counts are fixed per InstancedMesh: a new key remounts it when fixtures are added or removed.
  const countsKey = `${buckets.allInterior.length}-${buckets.sockets.length}-${rockerCount}-${detailCount}-${buckets.exterior.length}`;

  // Edit mode: click selects an editable group; pointer down on the selected group starts a drag along the walls.
  const pick = (list: WallFixture[]) =>
    editing
      ? {
          onClick: (e: ThreeEvent<MouseEvent>) => {
            const f = e.instanceId != null ? list[e.instanceId] : undefined;
            if (!f || !EDITABLE_TYPES.has(f.type)) return;
            e.stopPropagation();
            const idx = plates.filter((p) => p.groupId === f.groupId).sort((a, b) => a.gangIdx - b.gangIdx).findIndex((p) => p.id === f.id);
            selectFixtureGroup(f.groupId, Math.max(0, idx));
          },
          onPointerDown: (e: ThreeEvent<PointerEvent>) => {
            const f = e.instanceId != null ? list[e.instanceId] : undefined;
            if (!f || f.groupId !== selectedGroupId || e.button !== 0) return;
            e.stopPropagation();
            startFixtureDrag();
          },
        }
      : {};

  // End a drag wherever the pointer is released.
  const dragging = useFixtureState((s) => s.dragging);
  useEffect(() => {
    if (!dragging) return;
    const up = () => void endFixtureDrag();
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [dragging]);

  const selectedPlates = selectedGroupId ? plates.filter((f) => f.groupId === selectedGroupId) : [];

  return (
    <group name="house-electrical-fixtures">
      {/* Interior wall sockets, RJ45 outlets, light switches & shutter switches (skipped when exteriorOnly) */}
      {!exteriorOnly && buckets.allInterior.length > 0 && (
        <group key={`int-${countsKey}`}>
          <instancedMesh
            ref={plateRef}
            args={[resources.plateGeom, resources.plateMat, buckets.allInterior.length]}
            frustumCulled={false}
            {...pick(buckets.allInterior)}
          />
          {buckets.sockets.length > 0 && (
            <instancedMesh ref={wellRef} args={[resources.wellGeom, resources.wellMat, buckets.sockets.length]} frustumCulled={false} />
          )}
          {buckets.sockets.length > 0 && (
            <instancedMesh ref={pinRef} args={[resources.pinGeom, resources.pinMat, buckets.sockets.length]} frustumCulled={false} />
          )}
          {rockerCount > 0 && (
            <instancedMesh ref={rockerRef} args={[resources.rockerGeom, resources.rockerMat, rockerCount]} frustumCulled={false} />
          )}
          {detailCount > 0 && (
            <instancedMesh ref={detailRef} args={[resources.detailGeom, resources.detailMat, detailCount]} frustumCulled={false} />
          )}
        </group>
      )}

      {/* Exterior waterproof IP55 anthracite sockets */}
      {buckets.exterior.length > 0 && (
        <instancedMesh
          key={`ext-${countsKey}`}
          ref={extRef}
          args={[resources.extHousingGeom, resources.extMat, buckets.exterior.length]}
          frustumCulled={false}
          {...pick(buckets.exterior)}
        />
      )}

      {/* EV 22 kW Charger (Borne de recharge) on outer SW corner of House 9's Atelier (+Z facade) */}
      {house.id === 9 && (
        <group name="house9-ev-charger" position={[-11.18, 1.25, -2.07 + 0.065]}>
          <mesh geometry={resources.evBodyGeom} material={resources.extMat} />
          <mesh geometry={resources.evFaceGeom} position={[0, 0, 0.06]}>
            <meshStandardMaterial color="#1f242b" roughness={0.28} metalness={0.35} />
          </mesh>
          <mesh geometry={resources.evLedGeom} position={[0, 0.105, 0.068]}>
            <meshStandardMaterial color="#34d399" emissive="#10b981" emissiveIntensity={0.85} roughness={0.2} />
          </mesh>
          <mesh geometry={resources.evPortGeom} position={[0, -0.045, 0.066]} material={resources.detailMat} />
        </group>
      )}

      {/* Exterior frost-free water taps (RP — Robinet de Puisage) */}
      <group name="house-exterior-water-taps">
        {buckets.taps.map((tap) => (
          <group
            key={tap.id}
            position={[tap.x, tap.y, tap.z]}
            rotation={[0, facingToRotY(tap.facing), 0]}
            {...(editing
              ? {
                  onClick: (e: ThreeEvent<MouseEvent>) => {
                    e.stopPropagation();
                    selectFixtureGroup(tap.groupId, 0);
                  },
                  onPointerDown: (e: ThreeEvent<PointerEvent>) => {
                    if (tap.groupId !== selectedGroupId || e.button !== 0) return;
                    e.stopPropagation();
                    startFixtureDrag();
                  },
                }
              : {})}
          >
            {/* Chrome wall flange, brass spigot, angled spout, stem + blue butterfly handle */}
            <mesh geometry={resources.tapFlangeGeom} position={[0, 0, 0.008]} material={resources.tapChromeMat} />
            <mesh geometry={resources.tapBodyGeom} position={[0, 0, 0.056]} material={resources.tapBrassMat} />
            <mesh geometry={resources.tapSpoutGeom} position={[0, -0.022, 0.106]} rotation={[0.42, 0, 0]} material={resources.tapBrassMat} />
            <mesh geometry={resources.tapStemGeom} position={[0, 0.02, 0.064]} material={resources.tapBrassMat} />
            <mesh geometry={resources.tapHandleGeom} position={[0, 0.038, 0.064]} material={resources.tapBlueHandleMat} />
          </group>
        ))}
      </group>

      {/* Selection highlight: an emerald frame around each plate of the selected group */}
      {selectedPlates.map((f) => {
        const [px, py, pz] = offsetFromWall(f, f.type === 'tap' ? 0.06 : 0.02);
        const big = f.type === 'tap' ? 0.13 : f.type === 'ext_socket' ? 0.12 : 0.1;
        return (
          <mesh key={`sel-${f.id}`} position={[px, py, pz]} rotation={[0, facingToRotY(f.facing), 0]} renderOrder={5}>
            <boxGeometry args={[big, big + 0.01, f.type === 'tap' ? 0.14 : 0.05]} />
            <meshBasicMaterial color="#10b981" wireframe transparent opacity={0.95} depthTest={false} />
          </mesh>
        );
      })}
    </group>
  );
}
