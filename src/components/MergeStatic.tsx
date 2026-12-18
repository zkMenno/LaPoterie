/**
 * `<MergeStatic>`: bakes a static JSX subtree (a shed, a mast, raised beds) into one mesh per
 * material, so a 70-part mobile home costs a handful of draw calls instead of 70.
 *
 * The source meshes stay mounted but hidden, so React props, lights and click handlers keep
 * working. Parts whose materials look the same share one merged mesh (JSX gives every mesh
 * its own material object). Glowing parts (windows, lamp lenses) stay separate, so the dusk glow
 * changes them live without a re-bake. Once a second it checks the sources (geometry, material
 * settings, pose). If React rebuilt, moved or recoloured one, it bakes again, so the picture can
 * never go stale. Poses are compared relative to the root, so it also works inside a moving parent
 * (door leaves): the bake moves with the leaf.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { mergeMeshesByMaterial } from '../lib/mergeGroupByMaterial';
import { collectBakeable } from '../lib/mergeStaticCollect';

const CHECK_EVERY_S = 1;

export function MergeStatic({
  children,
  version,
  skipTransparent = false,
}: {
  children: ReactNode;
  /**
   * Bake again right after React applies a change to this value (an item deleted, selected or
   * refinished), instead of at the next once-a-second check.
   */
  version?: string | number;
  /** Leave transparent parts unbaked, so glass in different pieces keeps its own depth sorting. */
  skipTransparent?: boolean;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const state = useRef<{
    sources: Set<THREE.Object3D>;
    merged: THREE.Group | null;
    dispose: (() => void) | null;
    signature: string;
    lastCheck: number;
  }>({ sources: new Set(), merged: null, dispose: null, signature: '', lastCheck: Math.random() * CHECK_EVERY_S });

  const collect = (root: THREE.Group) =>
    collectBakeable(root, state.current.sources, state.current.merged, { skipTransparent });

  const unbake = () => {
    const st = state.current;
    st.sources.forEach((m) => (m.visible = true));
    st.sources.clear();
    if (st.merged) st.merged.removeFromParent();
    st.dispose?.();
    st.merged = null;
    st.dispose = null;
    st.signature = '';
  };

  const bake = () => {
    const root = rootRef.current;
    if (!root) return;
    root.updateMatrixWorld(true);
    const { meshes, signature } = collect(root);
    if (signature === state.current.signature) return;
    unbake();
    if (meshes.length < 2) return;
    const { group, dispose, sources } = mergeMeshesByMaterial(root, meshes, { keepAttributes: true, shareEqualMaterials: true });
    group.name = 'merged-static';
    root.add(group);
    sources.forEach((m) => {
      m.visible = false;
      state.current.sources.add(m);
    });
    state.current.merged = group;
    state.current.dispose = dispose;
    state.current.signature = signature;
  };

  useEffect(() => {
    bake();
    return unbake;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Props are on the three.js objects by the layout phase: bake before the frame is drawn.
  useLayoutEffect(() => {
    if (version !== undefined) bake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  useFrame(({ clock }) => {
    const st = state.current;
    // A baked source left the scene (React swapped a stand-in for a loaded model, or removed a part
    // outside `version`): its baked copy must go now, not at the next check.
    const root = rootRef.current;
    if (root && st.merged) {
      for (const m of st.sources) {
        let o: THREE.Object3D | null = m;
        while (o && o !== root) o = o.parent;
        if (!o) {
          bake();
          break;
        }
      }
    }
    const t = clock.elapsedTime;
    if (t - st.lastCheck < CHECK_EVERY_S) return;
    st.lastCheck = t;
    bake();
  });

  return <group ref={rootRef}>{children}</group>;
}
