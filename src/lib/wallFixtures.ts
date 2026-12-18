/**
 * Editable sockets, switches, RJ45, outdoor IP55 sockets and taps (Menno 16/12).
 *
 * Data: one plate per row (`/api/fixtures`), in house-local metres. Plates added together share a group (a double
 * socket) and move as one. `planKey` links a plate to Plan Electrique v2 (data/site/house9-fixtures.json).
 * Geometry convention (same as ElectricalFixtures3D.addRow): `facing` is the outward normal of the wall face the plate
 * sits on; the plate row runs along +Z on x-facing walls and along +X on z-facing walls.
 *
 * A tiny store (useSyncExternalStore) so the 3D layer, the info card and the toolbar share state without threading
 * props through Scene3D.
 */
import { useSyncExternalStore } from 'react';
import type { HouseMeta, RoomMeta } from '../types';
import { findRoomForPointLocal } from './snapAndMeasure';
import { itemFrontBearing } from './itemNudge';
import { navInput } from './navInput';
import { itemDragLock } from './itemDragLock';

export type WallFacing = '+x' | '-x' | '+z' | '-z';
export type WallFixtureType = 'socket' | 'ext_socket' | 'tap' | 'switch' | 'rj45' | 'shutter';

export interface WallFixture {
  id: number;
  homeId: number;
  groupId: string;
  gangIdx: number;
  type: WallFixtureType;
  x: number;
  y: number;
  z: number;
  facing: WallFacing;
  planKey: string;
}

export interface FixturePlanPlate {
  planKey: string;
  group: string;
  gang: number;
  type: WallFixtureType;
  x: number;
  y: number;
  z: number;
  facing: WallFacing;
}

/** A plate as sent to the API. */
export interface PlateDraft {
  type: WallFixtureType;
  x: number;
  y: number;
  z: number;
  facing: WallFacing;
  planKey?: string;
}

/** Types the family can edit now (switches, RJ45 and shutter switches stay as planned). */
export const EDITABLE_TYPES: ReadonlySet<WallFixtureType> = new Set(['socket', 'ext_socket', 'tap']);
export const FIXTURE_LABEL: Record<WallFixtureType, string> = {
  socket: 'Socket',
  ext_socket: 'Outdoor socket (IP55)',
  tap: 'Outdoor tap',
  switch: 'Light switch',
  rj45: 'Network (RJ45)',
  shutter: 'Shutter switch',
};

/** Centre-to-centre spacing of side-by-side plates (82 mm plate + 4 mm gap), IP55 housings a bit wider. */
export const GANG_STEP_M = 0.086;
export const EXT_GANG_STEP_M = 0.098;

export type AddPreset = 'socket' | 'double-socket' | 'ext-socket' | 'tap';
export const ADD_PRESETS: { id: AddPreset; label: string }[] = [
  { id: 'socket', label: 'Socket' },
  { id: 'double-socket', label: 'Double socket' },
  { id: 'ext-socket', label: 'Outdoor socket' },
  { id: 'tap', label: 'Outdoor tap' },
];

// ---------------------------------------------------------------------------------------------------------------
// Geometry (pure)

export const isXWall = (f: WallFacing) => f === '+x' || f === '-x';
export const alongOf = (p: { x: number; z: number; facing: WallFacing }) => (isXWall(p.facing) ? p.z : p.x);
export const normalOf = (f: WallFacing): [number, number] =>
  f === '+x' ? [1, 0] : f === '-x' ? [-1, 0] : f === '+z' ? [0, 1] : [0, -1];

export function facingToRotY(facing: WallFacing): number {
  if (facing === '+x') return Math.PI / 2;
  if (facing === '-x') return -Math.PI / 2;
  if (facing === '-z') return Math.PI;
  return 0;
}

/** Facing for a house-local surface normal; null for floors, ceilings and sloped faces. */
export function facingFromNormal(nx: number, ny: number, nz: number): WallFacing | null {
  if (Math.abs(ny) > 0.35) return null;
  if (Math.abs(nx) >= Math.abs(nz)) return nx >= 0 ? '+x' : '-x';
  return nz >= 0 ? '+z' : '-z';
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Move a whole group so plate `anchorIdx` lands at (x, z) on a wall with `facing`. The other plates keep their
 * spacing along the wall; heights shift by `dy`. Works across walls (round a corner, to another room).
 */
export function relocateGroup(
  group: PlateDraft[],
  anchorIdx: number,
  target: { x: number; z: number; facing: WallFacing },
  dy = 0
): PlateDraft[] {
  const anchor = group[anchorIdx] ?? group[0];
  const a0 = alongOf(anchor);
  const wallCoord = isXWall(target.facing) ? target.x : target.z;
  const newAlong = isXWall(target.facing) ? target.z : target.x;
  return group.map((p) => {
    const along = newAlong + (alongOf(p) - a0);
    const y = Math.min(2.6, Math.max(0.05, p.y + dy));
    return isXWall(target.facing)
      ? { ...p, x: r3(wallCoord), z: r3(along), y: r3(y), facing: target.facing }
      : { ...p, x: r3(along), z: r3(wallCoord), y: r3(y), facing: target.facing };
  });
}

/** Slide a group along its own wall by `d` metres (+ = +Z on x-walls, +X on z-walls). */
export function slideGroup(group: PlateDraft[], d: number): PlateDraft[] {
  return group.map((p) => (isXWall(p.facing) ? { ...p, z: r3(p.z + d) } : { ...p, x: r3(p.x + d) }));
}

/** Screen left/right (from the camera bearing in navInput) → sign along the group's wall. */
export function screenSideToAlong(house: Pick<HouseMeta, 'placement'>, facing: WallFacing, dir: 'left' | 'right'): 1 | -1 {
  const az = (navInput.cameraAzimuthDeg * Math.PI) / 180;
  const right: [number, number] = [Math.cos(az), Math.sin(az)];
  const v = dir === 'right' ? right : [-right[0], -right[1]];
  const h = (house.placement.rotationDeg * Math.PI) / 180;
  const lx = v[0] * Math.cos(h) - v[1] * Math.sin(h);
  const lz = v[0] * Math.sin(h) + v[1] * Math.cos(h);
  const t = isXWall(facing) ? lz : lx;
  return t >= 0 ? 1 : -1;
}

/** New plates for an "Add" preset at a wall spot. */
export function presetPlates(preset: AddPreset, at: { x: number; z: number; facing: WallFacing }, indoor: boolean): PlateDraft[] {
  const base = (type: WallFixtureType, y: number): PlateDraft => ({ type, x: r3(at.x), y, z: r3(at.z), facing: at.facing });
  if (preset === 'tap') return [base('tap', 0.5)];
  if (preset === 'ext-socket') return [base('ext_socket', 0.38)];
  if (preset === 'double-socket') {
    const first = base(indoor ? 'socket' : 'ext_socket', indoor ? 0.3 : 0.38);
    return [first, slideGroup([first], indoor ? GANG_STEP_M : EXT_GANG_STEP_M)[0]];
  }
  return [base(indoor ? 'socket' : 'ext_socket', indoor ? 0.3 : 0.38)];
}

/** The room in front of the plate (indoor) or, for an outer wall, the room behind it. */
export function roomForPlate(house: HouseMeta, p: { x: number; z: number; facing: WallFacing }): { room: RoomMeta | null; indoor: boolean } {
  const [nx, nz] = normalOf(p.facing);
  const front = findRoomForPointLocal(house, p.x + nx * 0.12, p.z + nz * 0.12);
  if (front) return { room: front, indoor: true };
  // Outer wall: step through the wall (up to ~45 cm thick) to find the room behind it.
  for (const d of [0.25, 0.45, 0.7]) {
    const behind = findRoomForPointLocal(house, p.x - nx * d, p.z - nz * d);
    if (behind) return { room: behind, indoor: false };
  }
  return { room: null, indoor: false };
}

/** Info card readout: where the group is. Corner distance is measured to the room's edges along the wall (≈). */
export function describeGroup(house: HouseMeta, group: PlateDraft[]) {
  const first = group[0];
  const { room, indoor } = roomForPlate(house, first);
  const along = group.map(alongOf);
  let cornerCm: number | null = null;
  if (room) {
    const [minX, minZ, maxX, maxZ] = room.bounds;
    const lo = isXWall(first.facing) ? minZ : minX;
    const hi = isXWall(first.facing) ? maxZ : maxX;
    const halfPlate = first.type === 'tap' ? 0.04 : 0.042;
    cornerCm = Math.max(0, Math.round(Math.min(Math.min(...along) - lo, hi - Math.max(...along)) * 100 - halfPlate * 100));
  }
  const bearing = itemFrontBearing(house, facingToRotY(first.facing));
  return {
    roomName: room?.name ?? null,
    indoor,
    wallLabel: `${indoor ? 'Wall' : 'Outer wall'} facing ${bearing.name}`,
    heightCm: Math.round(first.y * 100),
    cornerCm,
  };
}

/** How many plates differ from Plan Electrique (moved, removed or added). */
export function planChanges(fixtures: WallFixture[], plan: FixturePlanPlate[]): { moved: number; removed: number; added: number } {
  const byKey = new Map(fixtures.filter((f) => f.planKey).map((f) => [f.planKey, f]));
  let moved = 0;
  let removed = 0;
  for (const p of plan) {
    const f = byKey.get(p.planKey);
    if (!f) removed++;
    else if (f.facing !== p.facing || Math.abs(f.x - p.x) > 0.005 || Math.abs(f.y - p.y) > 0.005 || Math.abs(f.z - p.z) > 0.005) moved++;
  }
  return { moved, removed, added: fixtures.filter((f) => !f.planKey).length };
}

export function groupPlates(fixtures: WallFixture[], groupId: string): WallFixture[] {
  return fixtures.filter((f) => f.groupId === groupId).sort((a, b) => a.gangIdx - b.gangIdx);
}

const toDraft = (f: WallFixture | PlateDraft): PlateDraft => ({
  type: f.type,
  x: f.x,
  y: f.y,
  z: f.z,
  facing: f.facing,
  planKey: f.planKey || undefined,
});

// ---------------------------------------------------------------------------------------------------------------
// Store

interface HouseFixtures {
  fixtures: WallFixture[];
  plan: FixturePlanPlate[];
}

type Undo = { label: string; homeId: number; groupId: string; before: PlateDraft[] | null; existsAfter: boolean };

export interface FixtureState {
  byHome: Record<number, HouseFixtures | undefined>;
  /** Edit mode is on for this house (null = off). */
  editHomeId: number | null;
  selectedGroupId: string | null;
  /** Plate index inside the selected group that the user grabbed (anchor for wall moves). */
  selectedIdx: number;
  /** Waiting for a tap on a wall: move the selected group there, or add a new fixture there. */
  placing: null | { kind: 'move' } | { kind: 'add'; preset: AddPreset };
  /** Live preview of the selected group while dragging. */
  preview: PlateDraft[] | null;
  dragging: boolean;
  stepCm: 1 | 5 | 10;
  undo: Undo | null;
  busy: boolean;
  error: string | null;
}

let state: FixtureState = {
  byHome: {},
  editHomeId: null,
  selectedGroupId: null,
  selectedIdx: 0,
  placing: null,
  preview: null,
  dragging: false,
  stepCm: 5,
  undo: null,
  busy: false,
  error: null,
};
const listeners = new Set<() => void>();
const set = (patch: Partial<FixtureState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getFixtureState = () => state;
export function useFixtureState<T>(select: (s: FixtureState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state));
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

const loading = new Set<number>();
export async function loadFixtures(homeId: number, force = false): Promise<void> {
  if (!force && (state.byHome[homeId] || loading.has(homeId))) return;
  loading.add(homeId);
  try {
    const r = await call<HouseFixtures>(`/api/fixtures?home=${homeId}`);
    set({ byHome: { ...state.byHome, [homeId]: { fixtures: r.fixtures, plan: r.plan } } });
  } catch {
    /* offline or old server: the 3D layer falls back to the built-in plan */
  } finally {
    loading.delete(homeId);
  }
}

const setFixtures = (homeId: number, fixtures: WallFixture[]) => {
  const prev = state.byHome[homeId];
  set({ byHome: { ...state.byHome, [homeId]: { fixtures, plan: prev?.plan ?? [] } } });
};

export function setFixtureEditMode(homeId: number | null): void {
  if (state.dragging) itemDragLock.active = false;
  set({ editHomeId: homeId, selectedGroupId: null, placing: null, preview: null, dragging: false, error: null });
  if (homeId != null) void loadFixtures(homeId);
}

export function selectFixtureGroup(groupId: string | null, idx = 0): void {
  if (state.dragging) itemDragLock.active = false;
  set({ selectedGroupId: groupId, selectedIdx: idx, placing: null, preview: null, dragging: false, error: null });
}

export function setFixtureStep(stepCm: 1 | 5 | 10): void {
  set({ stepCm });
}

export function setFixturePlacing(placing: FixtureState['placing']): void {
  set({ placing, error: null });
}

export function selectedGroup(): WallFixture[] {
  const { editHomeId, selectedGroupId } = state;
  if (editHomeId == null || !selectedGroupId) return [];
  return groupPlates(state.byHome[editHomeId]?.fixtures ?? [], selectedGroupId);
}

async function mutate(label: string, groupId: string, run: () => Promise<{ fixtures: WallFixture[]; groupId?: string }>, before: PlateDraft[] | null, existsAfter: boolean) {
  const homeId = state.editHomeId;
  if (homeId == null) return null;
  set({ busy: true, error: null });
  try {
    const r = await run();
    setFixtures(homeId, r.fixtures);
    const gid = r.groupId ?? groupId;
    set({ busy: false, undo: { label, homeId, groupId: gid, before, existsAfter } });
    return gid;
  } catch (err) {
    set({ busy: false, error: err instanceof Error ? err.message : 'That did not work' });
    return null;
  }
}

/** Saves run one at a time, in order, so quick key presses never overtake each other on the server. */
let saveChain: Promise<unknown> = Promise.resolve();
let pendingSaves = 0;

/**
 * Plates of the selected group as the user last set them: the pending position while saves are in flight
 * (so a second key press builds on the first), else the saved one.
 */
export function currentSelectedDrafts(): PlateDraft[] {
  return state.preview && pendingSaves > 0 ? state.preview : selectedGroup().map(toDraft);
}

/** Save new positions for the selected group. */
export function saveSelectedGroup(plates: PlateDraft[], label = 'Move'): Promise<void> {
  const groupId = state.selectedGroupId;
  const homeId = state.editHomeId;
  if (!groupId || homeId == null) return Promise.resolve();
  const before = currentSelectedDrafts();
  pendingSaves++;
  set({ preview: plates });
  const run = saveChain.then(async () => {
    await mutate(
      label,
      groupId,
      () => call(`/api/fixtures/group/${encodeURIComponent(groupId)}`, { method: 'PUT', body: JSON.stringify({ homeId, plates: plates.map(toDraft) }) }),
      before,
      true
    );
    pendingSaves--;
    if (pendingSaves === 0) set({ preview: null });
  });
  saveChain = run.catch(() => undefined);
  return run;
}

export async function deleteSelectedGroup(): Promise<void> {
  const groupId = state.selectedGroupId;
  const homeId = state.editHomeId;
  if (!groupId || homeId == null) return;
  const before = selectedGroup().map(toDraft);
  const ok = await mutate('Delete', groupId, () => call(`/api/fixtures/group/${encodeURIComponent(groupId)}?home=${homeId}`, { method: 'DELETE' }), before, false);
  if (ok) set({ selectedGroupId: null });
}

export async function createGroup(plates: PlateDraft[], label: string): Promise<void> {
  const homeId = state.editHomeId;
  if (homeId == null) return;
  const gid = await mutate(label, '', () => call(`/api/fixtures`, { method: 'POST', body: JSON.stringify({ homeId, plates: plates.map(toDraft) }) }), null, true);
  if (gid) set({ selectedGroupId: gid, selectedIdx: 0, placing: null });
}

export async function duplicateSelectedGroup(): Promise<void> {
  const g = selectedGroup().map(toDraft);
  if (!g.length) return;
  const width = Math.max(...g.map(alongOf)) - Math.min(...g.map(alongOf));
  // New plates are the family's own: no plan link.
  await createGroup(slideGroup(g, width + 0.15).map((p) => ({ ...p, planKey: undefined })), 'Duplicate');
}

export async function resetFixturesToPlan(): Promise<void> {
  const homeId = state.editHomeId;
  if (homeId == null) return;
  set({ busy: true, error: null });
  try {
    const r = await call<{ fixtures: WallFixture[] }>(`/api/fixtures/reset`, { method: 'POST', body: JSON.stringify({ homeId }) });
    setFixtures(homeId, r.fixtures);
    set({ busy: false, undo: null, selectedGroupId: null });
  } catch (err) {
    set({ busy: false, error: err instanceof Error ? err.message : 'That did not work' });
  }
}

export async function undoLastFixtureChange(): Promise<void> {
  const u = state.undo;
  if (!u || state.editHomeId !== u.homeId) return;
  set({ busy: true, error: null });
  try {
    let r: { fixtures: WallFixture[] };
    if (u.before === null) {
      r = await call(`/api/fixtures/group/${encodeURIComponent(u.groupId)}?home=${u.homeId}`, { method: 'DELETE' });
      set({ selectedGroupId: null });
    } else if (u.existsAfter) {
      r = await call(`/api/fixtures/group/${encodeURIComponent(u.groupId)}`, { method: 'PUT', body: JSON.stringify({ homeId: u.homeId, plates: u.before }) });
    } else {
      r = await call(`/api/fixtures`, { method: 'POST', body: JSON.stringify({ homeId: u.homeId, groupId: u.groupId, plates: u.before }) });
    }
    setFixtures(u.homeId, r.fixtures);
    set({ busy: false, undo: null });
  } catch (err) {
    set({ busy: false, error: err instanceof Error ? err.message : 'That did not work' });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Wall interaction (called from the house shell's pointer events in Scene3D)

/** A tap/click on a wall of `house` at a house-local point and normal. Returns true when it was used. */
export function fixtureWallClick(house: HouseMeta, p: { x: number; z: number }, n: { x: number; y: number; z: number }): boolean {
  if (state.editHomeId !== house.id || !state.placing) return false;
  const facing = facingFromNormal(n.x, n.y, n.z);
  if (!facing) {
    set({ error: 'Tap a wall, not the floor or ceiling' });
    return true;
  }
  const at = { x: p.x, z: p.z, facing };
  if (state.placing.kind === 'add') {
    const indoor = roomForPlate(house, at).indoor;
    void createGroup(presetPlates(state.placing.preset, at, indoor), 'Add');
  } else {
    const g = selectedGroup().map(toDraft);
    if (g.length) void saveSelectedGroup(relocateGroup(g, state.selectedIdx, at), 'Move');
    set({ placing: null });
  }
  return true;
}

export function startFixtureDrag(): void {
  if (!state.selectedGroupId) return;
  // Synchronous lock: the walk/orbit camera must not turn while a fixture is dragged.
  itemDragLock.active = true;
  set({ dragging: true, preview: selectedGroup().map(toDraft) });
}

/** Pointer moves over a wall while dragging: preview the group there (it follows round corners). */
export function fixtureDragOver(house: HouseMeta, p: { x: number; z: number }, n: { x: number; y: number; z: number }): void {
  if (!state.dragging || state.editHomeId !== house.id) return;
  const facing = facingFromNormal(n.x, n.y, n.z);
  if (!facing) return;
  const g = selectedGroup().map(toDraft);
  if (!g.length) return;
  // Same wall: stay on its plane, so window reveals, frames and sills under the pointer do not pull the plate in.
  // A different facing (round a corner) or a wall more than 60 cm away is a real new wall.
  const cur = g[0];
  let { x, z } = p;
  if (facing === cur.facing) {
    if (isXWall(facing) && Math.abs(x - cur.x) < 0.6) x = cur.x;
    if (!isXWall(facing) && Math.abs(z - cur.z) < 0.6) z = cur.z;
  }
  set({ preview: relocateGroup(g, state.selectedIdx, { x, z, facing }) });
}

export async function endFixtureDrag(): Promise<void> {
  itemDragLock.active = false;
  if (!state.dragging) return;
  const preview = state.preview;
  set({ dragging: false });
  const g = selectedGroup();
  const changed =
    preview &&
    g.length &&
    preview.some((p, i) => Math.abs(p.x - g[i].x) > 0.002 || Math.abs(p.z - g[i].z) > 0.002 || p.facing !== g[i].facing);
  if (preview && changed) await saveSelectedGroup(preview, 'Move');
  else set({ preview: null });
}
