/**
 * Benchmark hook: with `?perfprobe=1` in the link, exposes the renderer, scene and camera as
 * `window.__lpThree` so `scripts/perf-frame.mjs` can count draws per object group.
 * Does nothing without the flag.
 */
import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';

const ON = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('perfprobe');

export function PerfProbe() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    if (!ON) return;
    (window as unknown as { __lpThree?: unknown }).__lpThree = { gl, scene, camera };
  }, [gl, scene, camera]);
  return null;
}
