/**
 * Adaptive quality ladder (pure logic, tested in server/__tests__/quality-ladder.test.mjs).
 * `AdaptiveQuality` in RenderQuality.tsx feeds it one frame-rate sample per second.
 *
 * Aim: a steady 60 fps or better, at the best quality the hardware can hold.
 *
 * Smooth (≥ fastFps for 3 samples) → one step up:
 *   resolution back to the screen's own → rounded furniture edges (after the boot screen) →
 *   supersampling in 0.25 steps up to `maxDpr`. Supersampling renders more pixels than the
 *   screen has: smooth edges on a 1440p monitor at 1× scale, no shimmer on frames and fences.
 * Each step up is a probe: if one of the next 3 samples is slow, it is undone at once and
 *   not tried again this visit.
 * Every resolution step up (also back towards the screen's own) is such a probe, so a laptop
 *   that is slow at one level and smooth at the next settles instead of bouncing.
 * Nothing changes before the boot screen is gone (file loads make the first seconds slow), and a
 *   steady ~30 fps counts as a refresh-rate cap (battery saver), not as slow hardware.
 * Slow (< slowFps for 2 samples) → one step down:
 *   supersampling → ambient occlusion → rounded edges → resolution below the screen's (to the
 *   floor) → post FX composer. AO and the composer never come back by themselves (they cost
 *   the most and would make the picture "pop").
 *
 * `resolutionOnly` (a fixed High/Ultra choice): the features stay as chosen; only the pixel
 * ratio moves, between `floorDpr` and `maxDpr` (its supersampling), on the same rules.
 */
import type { QualityState } from './qualityState';

export const SLOW_SAMPLES = 2;
export const FAST_SAMPLES = 3;
export const PROBE_SAMPLES = 3;
export const DPR_STEP = 0.25;

export interface LadderContext {
  /** The screen's own pixel ratio, capped by the tier. */
  nativeDpr: number;
  /** Supersampling ceiling (≥ nativeDpr). */
  maxDpr: number;
  /** Lowest pixel ratio the ladder may use. */
  floorDpr: number;
  slowFps: number;
  fastFps: number;
  allowBevels: boolean;
  /** The boot picture is gone: heavy upgrades may start. */
  bootDone: boolean;
  /** Fixed High/Ultra: never touch AO, composer or rounded edges, only the pixel ratio. */
  resolutionOnly?: boolean;
}

type Upgrade = { kind: 'bevels' } | { kind: 'dpr'; from: number };

export interface LadderState {
  dpr: number;
  dprCeiling: number;
  slow: number;
  fast: number;
  probe: null | { upgrade: Upgrade; samplesLeft: number };
  /** Rounded edges were too slow once: not tried again this visit. */
  bevelsBlocked: boolean;
}

export function createLadderState(nativeDpr: number): LadderState {
  return { dpr: nativeDpr, dprCeiling: Infinity, slow: 0, fast: 0, probe: null, bevelsBlocked: false };
}

const round = (v: number) => Number(v.toFixed(2));

/** One sample. Mutates `st`; returns the quality change to apply, or null. */
export function ladderStep(
  st: LadderState,
  q: QualityState,
  fps: number,
  ctx: LadderContext
): Partial<QualityState> | null {
  if (!ctx.bootDone) return null;
  // A steady 30 fps is a refresh-rate cap (battery saver, 30 Hz mode): fewer effects won't help.
  if (Math.abs(fps - 30) < 1.5) return null;
  const slow = fps < ctx.slowFps;
  const setDpr = (v: number) => {
    st.dpr = round(v);
    return { dpr: st.dpr };
  };

  // A fresh upgrade that made it slow is undone at once, and not tried again.
  if (st.probe) {
    if (slow) {
      const up = st.probe.upgrade;
      st.probe = null;
      st.slow = 0;
      st.fast = 0;
      if (up.kind === 'bevels') {
        st.bevelsBlocked = true;
        return { bevels: false };
      }
      st.dprCeiling = up.from;
      return setDpr(up.from);
    }
    st.probe.samplesLeft -= 1;
    if (st.probe.samplesLeft <= 0) st.probe = null;
  }

  if (slow) {
    st.fast = 0;
    st.slow += 1;
    if (st.slow < SLOW_SAMPLES) return null;
    st.slow = 0;
    if (st.dpr > ctx.nativeDpr) {
      st.dprCeiling = Math.min(st.dprCeiling, round(st.dpr - DPR_STEP));
      return setDpr(Math.max(ctx.nativeDpr, st.dpr - DPR_STEP));
    }
    if (ctx.resolutionOnly) {
      return st.dpr > ctx.floorDpr ? setDpr(Math.max(ctx.floorDpr, st.dpr - DPR_STEP)) : null;
    }
    if (q.ao) return { ao: false };
    if (q.bevels) {
      st.bevelsBlocked = true;
      return { bevels: false };
    }
    if (st.dpr > ctx.floorDpr) return setDpr(Math.max(ctx.floorDpr, st.dpr - DPR_STEP));
    if (q.composer) return { composer: false };
    return null;
  }

  st.slow = 0;
  if (fps < ctx.fastFps) {
    st.fast = 0;
    return null;
  }
  st.fast += 1;
  if (st.fast < FAST_SAMPLES || st.probe) return null;
  st.fast = 0;

  if (!ctx.resolutionOnly && !q.bevels && ctx.allowBevels && !st.bevelsBlocked && st.dpr >= ctx.nativeDpr) {
    st.probe = { upgrade: { kind: 'bevels' }, samplesLeft: PROBE_SAMPLES };
    return { bevels: true };
  }
  const next = Math.min(ctx.maxDpr, st.dprCeiling, st.dpr + DPR_STEP);
  // Below the screen's own resolution: back up first (probed too). Above: supersampling.
  if (next > st.dpr + 0.01) {
    st.probe = { upgrade: { kind: 'dpr', from: st.dpr }, samplesLeft: PROBE_SAMPLES };
    return setDpr(next);
  }
  return null;
}
