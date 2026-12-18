/**
 * Indoor culling: when the walker is inside a room, outdoor detail is not drawn.
 *
 * `<OutdoorOnly hidden>` hides its subtree in the main render pass (zero draw calls, no
 * traversal). The objects stay in memory, so stepping outside again shows them at once.
 * `<KeepHiddenShadows />` shows those subtrees again for the moment the sun's shadow map is
 * rendered, so the sun patches on the floor stay exactly as before (trees, sheds and the
 * neighbours' house still shade the windows). The shadow map only re-renders when the sun or
 * the walker's 4 m shadow cell changes, so this costs nothing per frame.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import type * as THREE from 'three';

const hiddenCasters = new Set<THREE.Object3D>();

export function OutdoorOnly({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  // Layout effect, not useEffect: the set must change in the same commit as `visible`.
  // With a passive effect, a shadow-map render could run between the commit (visible = true)
  // and the cleanup (still in the set): KeepHiddenShadows then put visible back to false, and
  // the subtree stayed hidden for good (House 11 furniture gone after walking over from House 9).
  useLayoutEffect(() => {
    const g = ref.current;
    if (!g) return;
    g.visible = !hidden;
    if (!hidden) return;
    hiddenCasters.add(g);
    return () => {
      hiddenCasters.delete(g);
      g.visible = true;
    };
  }, [hidden]);
  return (
    <group ref={ref} visible={!hidden}>
      {children}
    </group>
  );
}

export function KeepHiddenShadows() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const sm = gl.shadowMap;
    const original = sm.render;
    sm.render = function (...args: Parameters<typeof original>) {
      const willRender = sm.enabled && (sm.autoUpdate || sm.needsUpdate) && hiddenCasters.size > 0;
      if (!willRender) return original.apply(this, args);
      const groups = [...hiddenCasters];
      for (const g of groups) g.visible = true;
      try {
        return original.apply(this, args);
      } finally {
        for (const g of groups) g.visible = false;
      }
    };
    return () => {
      sm.render = original;
    };
  }, [gl]);
  return null;
}
