/**
 * Light fixtures (recessed downlights, soffits, wall sconces, pendants, pool niches) drawn as
 * one InstancedMesh per part type instead of 2–4 meshes per fixture.
 *
 * Why: each fixture was its own meshes with its own material: ~120 draw calls for House 9 and ~65
 * for House 11, even from the air where they are hidden under the roof (Dec 2026 profile).
 * Now: about one draw per part type (≤ 16 per house).
 *
 * Glow: each lens keeps its own colour and brightness multiplier in a per-instance `glow`
 * attribute; the dusk factor stays one material value (`emissiveIntensity`), so the glow still
 * follows the sun live, without rebuilding anything.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { buildFixtureBuckets, type FixtureGeomKey, type FixtureLike, type FixtureLook } from '../lib/lightFixtureBuckets';

/** MeshStandardMaterial whose emissive is multiplied by the per-instance `glow` attribute. */
function makeLookMaterial(look: FixtureLook): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: look.color,
    roughness: look.roughness,
    metalness: look.metalness,
    side: look.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (look.glowBy) {
    mat.emissive.set('#ffffff');
    mat.emissiveIntensity = 0;
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 glow;\nvarying vec3 vGlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGlow;')
        .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vGlow;');
    };
    mat.customProgramCacheKey = () => 'lp-fixture-glow';
  }
  return mat;
}

export function LightFixtureInstances({
  visuals,
  geoms,
  isLit,
  lightFactor,
  poolGlowFactor,
}: {
  visuals: readonly FixtureLike[];
  geoms: Record<FixtureGeomKey, THREE.BufferGeometry>;
  isLit: boolean;
  lightFactor: number;
  poolGlowFactor: number;
}) {
  const meshes = useMemo(() => {
    return buildFixtureBuckets(visuals).map((b) => {
      const mesh = new THREE.InstancedMesh(geoms[b.geom], makeLookMaterial(b.look), b.matrices.length);
      b.matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      if (b.look.glowBy) {
        // Per-instance attribute on a geometry shared by other buckets: give this mesh its own view.
        const geo = geoms[b.geom].clone();
        geo.setAttribute('glow', new THREE.InstancedBufferAttribute(new Float32Array(b.glows), 3));
        mesh.geometry = geo;
      }
      mesh.computeBoundingSphere();
      mesh.name = `fixtures:${b.geom}`;
      return { mesh, look: b.look };
    });
  }, [visuals, geoms]);

  useEffect(
    () => () => {
      for (const { mesh, look } of meshes) {
        (mesh.material as THREE.Material).dispose();
        if (look.glowBy) mesh.geometry.dispose();
        mesh.dispose();
      }
    },
    [meshes]
  );

  // Dusk glow and lit lens colour: material values only, no rebuild.
  useEffect(() => {
    for (const { mesh, look } of meshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.color.set(isLit && look.litColor ? look.litColor : look.color);
      if (look.glowBy) mat.emissiveIntensity = isLit ? (look.glowBy === 'pool' ? poolGlowFactor : lightFactor) : 0;
    }
  }, [meshes, isLit, lightFactor, poolGlowFactor]);

  return (
    <>
      {meshes.map(({ mesh }) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
    </>
  );
}
