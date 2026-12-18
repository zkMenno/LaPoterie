import { useEffect, useRef } from 'react';
import { useProgress } from '@react-three/drei';

/**
 * Drives the boot screen in index.html (#lp-boot, window.__lpBoot).
 *
 * Phases → bar:  bundle running 30 % · site data 40 % · 3D files 40 → 98 % · first frame → 100 %.
 * "Ready" = site data in, every queued Three.js file loaded, and the loader idle for QUIET_MS
 * (GLBs and textures queue in waves, so one idle moment is not enough). Then two animation
 * frames, so the canvas has drawn, before the picture fades out.
 * Safety net: fade out after MAX_WAIT_MS anyway, so a stuck file never blocks the app.
 */
const QUIET_MS = 600;
const MAX_WAIT_MS = 30000;

type BootApi = { set: (p: number, cap?: number, text?: string) => void; done: () => void };
const boot = (): BootApi | undefined => (window as unknown as { __lpBoot?: BootApi }).__lpBoot;

export function BootProgress({ siteLoaded }: { siteLoaded: boolean }) {
  const { active, loaded, total } = useProgress();
  const finished = useRef(false);

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    requestAnimationFrame(() => requestAnimationFrame(() => boot()?.done()));
  };

  useEffect(() => {
    boot()?.set(30, 40);
    const t = window.setTimeout(finish, MAX_WAIT_MS);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (siteLoaded) boot()?.set(40, 50, 'Loading the houses and the land…');
  }, [siteLoaded]);

  useEffect(() => {
    if (!siteLoaded || total === 0) return;
    const frac = loaded / total;
    const p = 40 + 58 * frac;
    boot()?.set(p, Math.min(98, p + 4));
  }, [siteLoaded, loaded, total]);

  useEffect(() => {
    if (!siteLoaded || active || total === 0 || loaded < total) return;
    const t = window.setTimeout(finish, QUIET_MS);
    return () => window.clearTimeout(t);
  }, [siteLoaded, active, loaded, total]);

  return null;
}
