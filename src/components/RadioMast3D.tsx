import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { RadioMast, TerrainData } from '../types';
import { sampleTerrainHeight } from '../../server/lib/terrainHeight';

/**
 * Self-supporting 3-leg lattice telecom mast (site_context.json `radioMasts`): tapering legs,
 * horizontal rings every 3 m, zig-zag diagonals, a top platform, 3 sectors of panel antennas,
 * 2 microwave dishes, equipment cabinets and a fenced compound.
 * Steel members share one instanced cylinder (1 draw call per mast); the rest is a few boxes.
 */
export function RadioMasts3D({ masts, terrain }: { masts: RadioMast[]; terrain: TerrainData }) {
  return (
    <group name="radio-masts">
      {masts.map((m) => (
        <Mast key={m.id} mast={m} terrain={terrain} />
      ))}
    </group>
  );
}

const up = new THREE.Vector3(0, 1, 0);

function Mast({ mast, terrain }: { mast: RadioMast; terrain: TerrainData }) {
  const baseY = useMemo(() => sampleTerrainHeight(terrain, mast.x, mast.z), [terrain, mast.x, mast.z]);

  const members = useMemo(() => {
    const out: { a: THREE.Vector3; b: THREE.Vector3; r: number }[] = [];
    const h = mast.heightM;
    // Leg positions at height y: equilateral triangle shrinking from base to top width.
    const leg = (i: number, y: number) => {
      const w = mast.baseWidthM + (mast.topWidthM - mast.baseWidthM) * (y / h);
      const rad = w / Math.sqrt(3);
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      return new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);
    };
    const step = 3;
    const levels: number[] = [];
    for (let y = 0; y < h - 0.01; y += step) levels.push(y);
    levels.push(h);
    for (let i = 0; i < 3; i++) out.push({ a: leg(i, 0), b: leg(i, h), r: 0.07 });
    levels.forEach((y, k) => {
      for (let i = 0; i < 3; i++) {
        out.push({ a: leg(i, y), b: leg((i + 1) % 3, y), r: 0.03 });
        if (k < levels.length - 1) {
          const y2 = levels[k + 1];
          const flip = k % 2 === 0;
          out.push({ a: leg(flip ? i : (i + 1) % 3, y), b: leg(flip ? (i + 1) % 3 : i, y2), r: 0.025 });
        }
      }
    });
    // Antenna support poles above the top.
    for (let i = 0; i < 3; i++) {
      const p = leg(i, h);
      out.push({ a: p.clone().setY(h - 2.2), b: p.clone().setY(h + 1.2), r: 0.045 });
    }
    return out;
  }, [mast]);

  const cyl = useMemo(() => new THREE.CylinderGeometry(1, 1, 1, 6, 1), []);
  useEffect(() => () => cyl.dispose(), [cyl]);
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    const dir = new THREE.Vector3();
    members.forEach((m, i) => {
      dir.subVectors(m.b, m.a);
      const len = dir.length();
      dummy.position.copy(m.a).addScaledVector(dir, 0.5);
      dummy.quaternion.setFromUnitVectors(up, dir.normalize());
      dummy.scale.set(m.r, len, m.r);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [members]);

  const h = mast.heightM;
  const topR = mast.topWidthM / Math.sqrt(3);
  const sectors = [0, 1, 2].map((i) => (i / 3) * Math.PI * 2 + Math.PI / 6);
  const steel = <meshStandardMaterial color="#a9adb0" metalness={0.6} roughness={0.45} />;

  return (
    <group name={mast.id} userData={{ label: mast.label }}>
      <group position={[mast.x, baseY, mast.z]}>
        <instancedMesh ref={ref} args={[cyl, undefined, members.length]} castShadow>
          {steel}
        </instancedMesh>
        {/* Concrete footing and top platform */}
        <mesh position={[0, 0.15, 0]} receiveShadow>
          <cylinderGeometry args={[mast.baseWidthM * 0.75, mast.baseWidthM * 0.8, 0.5, 3]} />
          <meshStandardMaterial color="#b9b4aa" roughness={0.9} />
        </mesh>
        <mesh position={[0, h - 1.9, 0]} castShadow>
          <cylinderGeometry args={[topR + 0.45, topR + 0.45, 0.08, 3]} />
          {steel}
        </mesh>
        {/* Panel antennas: 3 sectors × 2, facing outwards */}
        {sectors.flatMap((a, i) =>
          [-0.25, 0.25].map((off, j) => (
            <mesh
              key={`ant-${i}-${j}`}
              position={[Math.cos(a + off) * (topR + 0.2), h - 0.1, Math.sin(a + off) * (topR + 0.2)]}
              rotation={[0, -(a + off) + Math.PI / 2, 0]}
              castShadow
            >
              <boxGeometry args={[0.32, 2.0, 0.14]} />
              <meshStandardMaterial color="#e8e8e4" roughness={0.6} />
            </mesh>
          ))
        )}
        {/* Microwave dishes */}
        {[0.9, 3.2].map((a, i) => (
          <mesh
            key={`dish-${i}`}
            position={[Math.cos(a) * (topR + 0.25), h - 3.2 - i * 0.9, Math.sin(a) * (topR + 0.25)]}
            rotation={[0, -a, Math.PI / 2]}
            castShadow
          >
            <cylinderGeometry args={[0.32, 0.32, 0.22, 12]} />
            <meshStandardMaterial color="#f2f2ee" roughness={0.5} />
          </mesh>
        ))}
      </group>
      {(mast.cabinets ?? []).map(([x, z, rot], i) => (
        <mesh
          key={`cab-${i}`}
          position={[x, sampleTerrainHeight(terrain, x, z) + 0.8, z]}
          rotation={[0, (rot * Math.PI) / 180, 0]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[1.2, 1.6, 0.75]} />
          <meshStandardMaterial color="#d9dcd6" roughness={0.7} />
        </mesh>
      ))}
      {mast.fence && <Fence corners={mast.fence} terrain={terrain} />}
    </group>
  );
}

/** 2 m mesh fence: posts every ~2.5 m and a see-through panel. */
function Fence({ corners, terrain }: { corners: [number, number][]; terrain: TerrainData }) {
  const { posts, panels } = useMemo(() => {
    const posts: [number, number, number][] = [];
    const panels: { x: number; y: number; z: number; len: number; rot: number }[] = [];
    for (let i = 0; i < corners.length; i++) {
      const [ax, az] = corners[i];
      const [bx, bz] = corners[(i + 1) % corners.length];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(len / 2.5));
      for (let k = 0; k < n; k++) {
        const x = ax + ((bx - ax) * k) / n;
        const z = az + ((bz - az) * k) / n;
        posts.push([x, sampleTerrainHeight(terrain, x, z), z]);
      }
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      panels.push({ x: mx, y: sampleTerrainHeight(terrain, mx, mz), z: mz, len, rot: -Math.atan2(bz - az, bx - ax) });
    }
    return { posts, panels };
  }, [corners, terrain]);
  return (
    <group name="mast-fence">
      {posts.map(([x, y, z], i) => (
        <mesh key={`p-${i}`} position={[x, y + 1.0, z]}>
          <cylinderGeometry args={[0.03, 0.03, 2.0, 5]} />
          <meshStandardMaterial color="#6f7a6a" />
        </mesh>
      ))}
      {panels.map((p, i) => (
        <mesh key={`f-${i}`} position={[p.x, p.y + 1.0, p.z]} rotation={[0, p.rot, 0]}>
          <boxGeometry args={[p.len, 1.9, 0.02]} />
          <meshStandardMaterial color="#7d8a78" transparent opacity={0.28} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}
