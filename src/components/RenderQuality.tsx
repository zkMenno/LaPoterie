/**
 * Render quality layer: soft image-based light (IBL), ambient occlusion, tone mapping and the
 * adaptive quality controller.
 *
 * Why: with only ambient + hemisphere light, every wall of a room got the same flat light
 * ("2005 game" look). An environment map gives each surface direction its own light, and
 * ambient occlusion darkens corners, skirting lines and the floor under furniture.
 *
 * - Environment: a PMREM of three's RoomEnvironment (neutral soft-box studio). Its strength
 *   follows the sun, so nights stay dark. Cheap: one pre-filtered cube texture, no extra draws.
 * - Post FX (high tier only): N8AO ambient occlusion + MSAA + neutral tone mapping.
 * - AdaptiveQuality: measures the frame rate each second and walks a quality ladder
 *   (see `AdaptiveQuality`). State lives in `lib/qualityState.ts`.
 */
import { useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { EffectComposer, N8AO, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { fixedChoiceDpr, getPerfProfile, getQualityChoice } from '../lib/perfProfile';
import {
  bootFinished,
  getQuality,
  getQualityOverride,
  reportFps,
  setQuality,
  useQuality,
} from '../lib/qualityState';
import { createLadderState, ladderStep, type LadderContext, type LadderState } from '../lib/qualityLadder';

/** IBL strength for a sun altitude in degrees. Day ≈ 0.55, twilight fades, night ≈ 0.06. */
export function environmentIntensityForSun(altitudeDeg: number): number {
  if (altitudeDeg <= -6) return 0.06;
  if (altitudeDeg >= 12) return 0.55;
  const t = (altitudeDeg + 6) / 18;
  return 0.06 + t * (0.55 - 0.06);
}

export function SceneEnvironment({ sunAltitudeDeg }: { sunAltitudeDeg: number }) {
  const { gl, scene } = useThree();
  const [envTexture, setEnvTexture] = useState<THREE.Texture | null>(null);

  // Create and dispose in the same effect, so React StrictMode's double run never leaves
  // scene.environment pointing at a disposed render target (black IBL).
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const rt = pmrem.fromScene(room, 0.04);
    room.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    pmrem.dispose();
    scene.environment = rt.texture;
    setEnvTexture(rt.texture);
    return () => {
      if (scene.environment === rt.texture) scene.environment = null;
      rt.dispose();
    };
  }, [gl, scene]);

  useEffect(() => {
    scene.environmentIntensity = environmentIntensityForSun(sunAltitudeDeg);
  }, [scene, sunAltitudeDeg, envTexture]);

  return null;
}

/** Whether the post FX composer runs at start (decides if the default framebuffer needs MSAA). */
export function postFxEnabledAtStart(): boolean {
  return getQuality().composer;
}

export function PostEffects({ walk, houseOpacity }: { walk: boolean; houseOpacity: number }) {
  const { composer, ao } = useQuality();
  const dpr = useThree((s) => s.viewport.dpr);
  if (!composer) return null;

  // See-through houses keep depthWrite on their faded walls, so AO would read those walls and
  // draw dark halos. Skip AO until the house is solid again.
  const showAo = ao && houseOpacity >= 0.99;

  // Walk: room-scale occlusion (corners, skirting, under furniture).
  // Orbit: wider radius so eaves, terraces and trees ground the houses.
  // Sample counts are explicit ("medium" preset): the wrapper resets omitted ones on prop change.
  // AO always runs at half resolution with depth-aware upsampling: occlusion is soft and
  // low-frequency, so it looks the same at a quarter of the cost (the biggest post FX cost on
  // integrated GPUs, Dec 2026 profile).
  return (
    // Supersampled (≥ 1.5× pixels): 2× MSAA is enough on top, and keeps the buffers smaller.
    <EffectComposer multisampling={dpr >= 1.5 ? 2 : 4} enableNormalPass={false}>
      <>
        {showAo && (
          <N8AO
            aoRadius={walk ? 1.1 : 3.2}
            distanceFalloff={walk ? 0.5 : 1.2}
            intensity={walk ? 3.4 : 1.8}
            aoSamples={16}
            denoiseSamples={8}
            denoiseRadius={12}
            halfRes
            depthAwareUpsampling
          />
        )}
      </>
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
    </EffectComposer>
  );
}

const WINDOW_S = 1;
/** Supersampling stops at about this many rendered pixels (≈ 4K × 1.8). */
const PIXEL_BUDGET = 15_000_000;

/**
 * Measures the frame rate each second and feeds it to the quality ladder
 * (`lib/qualityLadder.ts`, which documents the steps). Windows with a long frame
 * (file loads, rebuilds, tab switches) are skipped.
 */
export function AdaptiveQuality() {
  const size = useThree((s) => s.size);
  const perf = getPerfProfile();
  const deviceDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const nativeDpr = Math.max(1, Math.min(perf.dpr[1], deviceDpr));
  const budgetDpr = Math.sqrt(PIXEL_BUDGET / Math.max(1, size.width * size.height));
  const desktop = perf.tier === 'high' || perf.tier === 'ultra';
  // A fixed choice (Low/Medium/High/Ultra) keeps its features; only the resolution adapts. It starts
  // at the screen's own, adds its supersampling (High 1.25×, Ultra 1.5×) while ≥ 58 fps, and when slow
  // steps back down to 1 CSS pixel per pixel (below the screen's own on a 2× screen).
  const fixed = getQualityChoice() !== 'auto' && !getQualityOverride();
  const ctx: LadderContext = fixed
    ? {
        nativeDpr,
        maxDpr: fixedChoiceDpr(perf.tier, size.width, size.height) ?? nativeDpr,
        floorDpr: 1,
        slowFps: desktop ? 50 : 42,
        fastFps: 58,
        allowBevels: false,
        bootDone: false,
        resolutionOnly: true,
      }
    : {
        nativeDpr,
        maxDpr: Math.max(nativeDpr, Math.min(nativeDpr * perf.maxSupersample, budgetDpr)),
        floorDpr: perf.isLowEnd ? 0.85 : 1,
        slowFps: desktop ? 50 : 42,
        fastFps: 58,
        allowBevels: perf.tier !== 'low',
        bootDone: false,
      };

  const ladder = useRef<LadderState>(createLadderState(nativeDpr));

  // The canvas got smaller (or the window moved to another screen): stay within the new ceiling.
  useEffect(() => {
    if (ladder.current.dpr > ctx.maxDpr + 0.01) {
      ladder.current.dpr = ctx.maxDpr;
      setQuality({ dpr: ctx.maxDpr });
    }
  }, [ctx.maxDpr]);
  const win = useRef({ frames: 0, time: 0, spike: false });

  useFrame((_, delta) => {
    const w = win.current;
    if (delta > 0.25) w.spike = true;
    w.frames += 1;
    w.time += Math.min(delta, 0.25);
    if (w.time < WINDOW_S) return;

    const fps = w.frames / w.time;
    const unreliable = w.spike || document.hidden;
    w.frames = 0;
    w.time = 0;
    w.spike = false;
    if (unreliable) return;
    reportFps(fps);

    const q = getQuality();
    if (q.locked && !fixed) return;
    const patch = ladderStep(ladder.current, q, fps, { ...ctx, bootDone: bootFinished() });
    if (patch) setQuality(patch);
  });

  return null;
}
