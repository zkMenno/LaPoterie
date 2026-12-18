/**
 * Live render-quality switches, shared by the adaptive quality controller (RenderQuality.tsx),
 * the post FX stack and the furniture builder. A tiny store: React reads it with `useQuality`.
 *
 * Start state by tier (see perfProfile.ts):
 * - high/ultra: post FX composer + ambient occlusion. Rounded furniture edges come later, once the
 *         scene has loaded and runs smoothly ("upgrade").
 * - mid:  no post FX. Rounded edges may come later the same way.
 * - low:  everything off.
 * A fixed choice in the Graphics quality setting (Low/Medium/High/Ultra) locks that level.
 * `?quality=high` turns everything on and `?quality=standard` everything off; both lock the state.
 */
import { useSyncExternalStore } from 'react';
import { getPerfProfile, getQualityChoice, isDesktopGpuTier } from './perfProfile';

export interface QualityState {
  /** EffectComposer (MSAA + neutral tone mapping). */
  readonly composer: boolean;
  /** N8AO ambient occlusion (needs the composer). */
  readonly ao: boolean;
  /** Rounded furniture edges (more triangles, only visible up close). */
  readonly bevels: boolean;
  /**
   * Pixel ratio chosen by the controller, or null for the tier default. The <Canvas dpr> prop
   * reads it: R3F re-applies that prop on every render, so it must be the single source.
   */
  readonly dpr: number | null;
  /**
   * Features are fixed: `?quality=` (nothing changes) or a fixed Graphics quality choice (only the
   * resolution adapts).
   */
  readonly locked: boolean;
}

export type QualityOverride = 'high' | 'standard' | null;

export function getQualityOverride(): QualityOverride {
  if (typeof window === 'undefined') return null;
  try {
    const q = new URLSearchParams(window.location.search).get('quality');
    return q === 'high' || q === 'standard' ? q : null;
  } catch {
    return null;
  }
}

function initialState(): QualityState {
  const override = getQualityOverride();
  if (override === 'high') return { composer: true, ao: true, bevels: true, dpr: null, locked: true };
  if (override === 'standard') return { composer: false, ao: false, bevels: false, dpr: null, locked: true };
  const tier = getPerfProfile().tier;
  const high = isDesktopGpuTier(tier);
  // A fixed choice in Graphics quality: exactly that level's features. It starts at the screen's own
  // resolution; AdaptiveQuality adds the level's supersampling only while the frame rate holds.
  if (getQualityChoice() !== 'auto') {
    return { composer: high, ao: high, bevels: tier !== 'low', dpr: null, locked: true };
  }
  return { composer: high, ao: high, bevels: false, dpr: null, locked: false };
}

let state: QualityState | null = null;
const listeners = new Set<() => void>();

export function getQuality(): QualityState {
  if (!state) state = initialState();
  return state;
}

export function setQuality(patch: Partial<Omit<QualityState, 'locked'>>): void {
  const cur = getQuality();
  const next = { ...cur, ...patch };
  if (
    next.composer === cur.composer &&
    next.ao === cur.ao &&
    next.bevels === cur.bevels &&
    next.dpr === cur.dpr
  ) {
    return;
  }
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useQuality(): QualityState {
  return useSyncExternalStore(subscribe, getQuality, getQuality);
}

let lastFps = 0;

/** AdaptiveQuality reports the frame rate of each 1 s window (also when nothing may change). */
export function reportFps(fps: number): void {
  lastFps = fps;
}

/** The latest measured frame rate, 0 before the first full second. */
export function getLastFps(): number {
  return lastFps;
}

const getDpr = () => getQuality().dpr;

/** Only the pixel ratio: the big Scene3D component re-renders when it changes, not on other steps. */
export function useQualityDpr(): number | null {
  return useSyncExternalStore(subscribe, getDpr, getDpr);
}

/** True once the boot picture in index.html has faded out (all first-load files are in). */
export function bootFinished(): boolean {
  if (typeof document === 'undefined') return true;
  const el = document.getElementById('lp-boot');
  return !el || el.classList.contains('lp-out');
}
