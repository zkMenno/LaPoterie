import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { GardenPlan, HouseMeta, TerrainData } from '../types';
import { buildHousePads, sampleGradedTerrainY } from '../lib/groundGrading';
import { createOrganicPuffGeometry, seededRandom } from '../lib/organicPuff';
import { getSiteTextureLibrary } from '../lib/foliageTextures';
import { earthworkGrid, earthworkProfile, sampleTerrainHeight } from '../../server/lib/terrainHeight';

/**
 * Menno's garden from GardenLayer (site_context.json `gardenPlan`, scripts/import-gardenlayer.mjs):
 * street hedge, hugelswale orchard and loose plants, plus the hugelswale earthwork itself.
 * Three draw calls for plants (trunks, leafy puffs, bare winter puffs) and one per earthwork.
 */
export function GardenPlan3D({
  plan,
  terrain,
  houses = [],
  isWinter,
}: {
  plan: GardenPlan;
  terrain: TerrainData;
  houses?: HouseMeta[];
  isWinter: boolean;
}) {
  return (
    <group name="garden-plan">
      <GardenPlants plan={plan} terrain={terrain} houses={houses} isWinter={isWinter} />
      {(terrain.earthworks ?? []).map((e) => (
        <HugelswaleMesh key={e.id} earthworkId={e.id} terrain={terrain} />
      ))}
    </group>
  );
}

interface Instance {
  matrix: THREE.Matrix4;
  color: THREE.Color;
}

function GardenPlants({
  plan,
  terrain,
  houses,
  isWinter,
}: {
  plan: GardenPlan;
  terrain: TerrainData;
  houses: HouseMeta[];
  isWinter: boolean;
}) {
  const tex = useMemo(() => getSiteTextureLibrary(), []);
  const puffGeom = useMemo(() => createOrganicPuffGeometry(1, 'garden-plan-puff'), []);
  const trunkGeom = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.05, 0.1, 1, 6, 1);
    g.translate(0, 0.5, 0);
    return g;
  }, []);
  useEffect(
    () => () => {
      puffGeom.dispose();
      trunkGeom.dispose();
    },
    [puffGeom, trunkGeom]
  );

  const { trunks, leafy, bare } = useMemo(() => {
    const trunks: Instance[] = [];
    const leafy: Instance[] = [];
    const bare: Instance[] = [];
    const dummy = new THREE.Object3D();
    const twig = ['#6f6252', '#7b6c5a', '#655848'];
    const pads = buildHousePads(houses, terrain); // stand on the graded ground near the houses
    for (const p of plan.plants) {
      const rand = seededRandom(p.id);
      const y0 = sampleGradedTerrainY(terrain, p.x, p.z, pads);
      const r = Math.max(0.3, p.radiusM);
      const h = Math.max(0.6, p.heightM);
      const leafless = isWinter && !p.evergreen;
      const base = new THREE.Color(p.color);
      const out = leafless ? bare : leafy;

      // Tree: clear stem up to ~40 % of height; shrub: foliage from the ground.
      const crownBase = p.form === 'tree' ? h * 0.4 : 0.1;
      if (p.form === 'tree') {
        const stemR = Math.max(0.6, Math.min(2.2, h / 4));
        dummy.position.set(p.x, y0 - 0.1, p.z);
        dummy.rotation.set((rand() - 0.5) * 0.06, 0, (rand() - 0.5) * 0.06);
        dummy.scale.set(stemR, crownBase + 0.4, stemR);
        dummy.updateMatrix();
        trunks.push({ matrix: dummy.matrix.clone(), color: new THREE.Color('#ffffff') });
      }

      const crownH = h - crownBase;
      const count = leafless ? 3 : p.form === 'tree' ? 5 : 4;
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2 + rand() * 0.8;
        const radial = k === 0 ? 0 : r * (0.3 + rand() * 0.25);
        const pr = r * (k === 0 ? 0.75 : 0.55 + rand() * 0.15) * (leafless ? 0.75 : 1);
        const py = y0 + crownBase + crownH * (k === 0 ? 0.55 : 0.35 + rand() * 0.3);
        dummy.position.set(p.x + Math.cos(a) * radial, py, p.z + Math.sin(a) * radial);
        dummy.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
        dummy.scale.set(pr, (crownH / 2) * (0.85 + rand() * 0.2), pr);
        dummy.updateMatrix();
        const c = leafless
          ? new THREE.Color(twig[Math.floor(rand() * twig.length)])
          : base.clone().offsetHSL(0, 0, (rand() - 0.5) * 0.08);
        out.push({ matrix: dummy.matrix.clone(), color: c });
      }
    }
    return { trunks, leafy, bare };
  }, [plan, terrain, houses, isWinter]);

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const leafyRef = useRef<THREE.InstancedMesh>(null);
  const bareRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const fill = (mesh: THREE.InstancedMesh | null, list: Instance[]) => {
      if (!mesh) return;
      list.forEach((it, i) => {
        mesh.setMatrixAt(i, it.matrix);
        mesh.setColorAt(i, it.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    };
    fill(trunkRef.current, trunks);
    fill(leafyRef.current, leafy);
    fill(bareRef.current, bare);
  }, [trunks, leafy, bare]);

  return (
    <>
      {trunks.length > 0 && (
        <instancedMesh key={`gp-trunks-${trunks.length}`} ref={trunkRef} args={[trunkGeom, undefined, trunks.length]} castShadow>
          <meshStandardMaterial map={tex.bark.map} roughness={0.95} />
        </instancedMesh>
      )}
      {leafy.length > 0 && (
        <instancedMesh
          key={`gp-leafy-${leafy.length}-${isWinter ? 'w' : 's'}`}
          ref={leafyRef}
          args={[puffGeom, undefined, leafy.length]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            map={tex.foliageLeaf.map}
            bumpMap={tex.foliageLeaf.bumpMap}
            bumpScale={tex.foliageLeaf.bumpScale ?? 0.068}
            roughness={1}
            vertexColors
          />
        </instancedMesh>
      )}
      {bare.length > 0 && (
        <instancedMesh key={`gp-bare-${bare.length}`} ref={bareRef} args={[puffGeom, undefined, bare.length]}>
          <meshStandardMaterial
            map={tex.foliageLeaf.map}
            roughness={0.96}
            vertexColors
            transparent
            opacity={0.55}
            depthWrite={false}
          />
        </instancedMesh>
      )}
    </>
  );
}

/**
 * The hugelswale at 20 × 50 cm, finer than the 1.5 m terrain grid: a damp grassy swale and a
 * mulched mound. Heights come from the shared sampler, so plants and the walk camera agree.
 */
function HugelswaleMesh({ earthworkId, terrain }: { earthworkId: string; terrain: TerrainData }) {
  const geometry = useMemo(() => {
    const e = (terrain.earthworks ?? []).find((w) => w.id === earthworkId);
    if (!e) return null;
    const grid = earthworkGrid(e, 0.5, 0.2, 0.6);
    const pos = new Float32Array(grid.points.length * 3);
    const col = new Float32Array(grid.points.length * 3);
    const grass = new THREE.Color('#6f8a45');
    const swale = new THREE.Color('#4f6a34');
    const mulch = new THREE.Color('#6b5238');
    const c = new THREE.Color();
    grid.points.forEach(([x, z], i) => {
      const o = grid.offsets[i];
      pos[i * 3] = x;
      pos[i * 3 + 1] = sampleTerrainHeight(terrain, x, z) + 0.03;
      pos[i * 3 + 2] = z;
      const d = earthworkProfile(e, o);
      if (d > 0.05) c.copy(mulch).lerp(grass, Math.max(0, 1 - d / e.bermHeightM) * 0.6);
      else if (d < -0.02) c.copy(swale);
      else c.copy(grass);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    });
    const idx: number[] = [];
    for (let r = 0; r < grid.rows - 1; r++) {
      for (let k = 0; k < grid.cols - 1; k++) {
        const a = r * grid.cols + k;
        const b = a + 1;
        const d = a + grid.cols;
        idx.push(a, d, b, b, d, d + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Grid order flips with the swale side; make sure the faces point up.
    const n = g.getAttribute('normal');
    let up = 0;
    for (let i = 0; i < n.count; i++) up += n.getY(i);
    if (up < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      g.setIndex(idx);
      g.computeVertexNormals();
    }
    return g;
  }, [earthworkId, terrain]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} receiveShadow name={`earthwork-${earthworkId}`}>
      <meshStandardMaterial vertexColors roughness={1} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  );
}
