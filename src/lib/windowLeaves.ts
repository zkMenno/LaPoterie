import * as THREE from 'three';

/**
 * Openable window leaves. scripts/build-houses.mjs writes each leaf of an opening with `leaves` (house JSON) as a
 * node `window_leaf_<id>` with extras.windowLeaf (= WindowLeafMotion); GLTFLoader puts that in userData.
 * The GLB pose is "closed". This module keeps the open state per leaf (view-only, not saved) and the leaf objects
 * for the walk aim.
 */
export interface WindowLeafMotion {
  id: string;
  label: string;
  /** Oscillo: the top tilts inward about the bottom rail. */
  tilt: boolean;
  /** Casement: swings inward about the hinge line (child "turn" node). */
  turn: boolean;
  /** Sliding leaf: metres along the wall axis when open (signed). */
  slide: number;
  wallAxis: 'x' | 'z';
  tiltSign: number;
  tiltAngle: number;
  turnSign: number;
  turnAngle: number;
  /** Opening direction read from the plan with a guess (see DECISIONS 2026-12-18). */
  estimated: boolean;
}

export type WindowLeafStep = 'closed' | 'tilt' | 'open';

export function leafSteps(m: WindowLeafMotion): WindowLeafStep[] {
  const steps: WindowLeafStep[] = ['closed'];
  if (m.tilt) steps.push('tilt');
  if (m.turn || m.slide !== 0) steps.push('open');
  return steps;
}

const state = new Map<string, WindowLeafStep>();

/** `${houseId}:${leafId}` → current step (default closed). */
export function getLeafStep(key: string): WindowLeafStep {
  return state.get(key) ?? 'closed';
}

/** Next step in the leaf's cycle: closed → (tilt) → open → closed. */
export function nextLeafStep(m: WindowLeafMotion, current: WindowLeafStep): WindowLeafStep {
  const steps = leafSteps(m);
  const i = steps.indexOf(current);
  return steps[(i + 1) % steps.length];
}

export function cycleLeaf(key: string, m: WindowLeafMotion): WindowLeafStep {
  const next = nextLeafStep(m, getLeafStep(key));
  if (next === 'closed') state.delete(key);
  else state.set(key, next);
  return next;
}

/** Word for the walk prompt / button: what the next press does. */
export function leafActionLabel(m: WindowLeafMotion, current: WindowLeafStep): string {
  const next = nextLeafStep(m, current);
  if (next === 'tilt') return 'Tilt';
  if (next === 'open') return 'Open';
  return 'Close';
}

/** Target pose for a step: tilt angle (rad), turn angle (rad), slide (m). */
export function leafPose(m: WindowLeafMotion, step: WindowLeafStep): { tilt: number; turn: number; slide: number } {
  if (step === 'tilt') return { tilt: m.tiltSign * m.tiltAngle, turn: 0, slide: 0 };
  if (step === 'open') return { tilt: 0, turn: m.turn ? m.turnSign * m.turnAngle : 0, slide: m.slide };
  return { tilt: 0, turn: 0, slide: 0 };
}

/** Walks up from a hit object to the leaf node (the one carrying userData.windowLeaf). */
export function findLeafNode(obj: THREE.Object3D | null): THREE.Object3D | null {
  let o: THREE.Object3D | null = obj;
  while (o) {
    if (o.userData?.windowLeaf) return o;
    o = o.parent;
  }
  return null;
}

/** Leaf nodes currently in the scene, per house (for the walk aim). */
export const leafRegistry = new Map<number, THREE.Object3D[]>();
