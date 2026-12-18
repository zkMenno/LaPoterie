import { useEffect, useRef, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import type { SplatMesh as SparkSplatMesh, SparkRenderer as SparkRendererType } from '@sparkjsdev/spark';
import type { SplatAlign, SplatCapture, SplatGizmoMode } from '../types';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

interface SplatLayerProps {
  splat: SplatCapture;
  align: SplatAlign;
  opacity: number;
  gizmoEnabled: boolean;
  gizmoMode: SplatGizmoMode;
  onAlignChange: (next: SplatAlign) => void;
  onDragActiveChange: (active: boolean) => void;
  onStatusChange?: (status: { loading: boolean; error: string | null }) => void;
}

export function SplatLayer({
  splat,
  align,
  opacity,
  gizmoEnabled,
  gizmoMode,
  onAlignChange,
  onDragActiveChange,
  onStatusChange,
}: SplatLayerProps) {
  const { gl, scene } = useThree();
  const groupRef = useRef<THREE.Group | null>(null);
  const [groupObj, setGroupObj] = useState<THREE.Group | null>(null);
  const [splatMesh, setSplatMesh] = useState<SparkSplatMesh | null>(null);
  const isGizmoDragging = useRef(false);

  // Mount SparkRenderer once while SplatLayer is active
  useEffect(() => {
    let cancelled = false;
    let rendererObj: SparkRendererType | null = null;

    import('@sparkjsdev/spark')
      .then(({ SparkRenderer }) => {
        if (cancelled) return;
        rendererObj = new SparkRenderer({ renderer: gl });
        scene.add(rendererObj);
      })
      .catch((err) => {
        if (!cancelled) {
          onStatusChange?.({
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to initialize Spark.js renderer',
          });
        }
      });

    return () => {
      cancelled = true;
      if (rendererObj) {
        scene.remove(rendererObj);
        rendererObj = null;
      }
    };
  }, [gl, scene, onStatusChange]);

  // Fetch & construct SplatMesh whenever splat.url changes
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    let activeMesh: SparkSplatMesh | null = null;

    onStatusChange?.({ loading: true, error: null });
    setSplatMesh(null);

    (async () => {
      try {
        const [{ SplatMesh, SplatFileType }, res] = await Promise.all([
          import('@sparkjsdev/spark'),
          fetch(splat.url, { credentials: 'include', signal: controller.signal }),
        ]);

        if (!res.ok) {
          throw new Error(`Failed to fetch splat (${res.status})`);
        }
        const buf = await res.arrayBuffer();
        if (cancelled) return;

        const fileType = splat.format === 'spz' ? SplatFileType.SPZ : SplatFileType.SPLAT;
        const mesh = new SplatMesh({
          fileBytes: new Uint8Array(buf),
          fileType,
          fileName: `${splat.id}.${splat.format}`,
        });
        activeMesh = mesh;
        await mesh.initialized;

        if (cancelled) {
          mesh.dispose();
          return;
        }
        mesh.opacity = opacity;
        setSplatMesh(mesh);
        onStatusChange?.({ loading: false, error: null });
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return;
        onStatusChange?.({
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load Gaussian Splat',
        });
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeMesh) {
        activeMesh.dispose();
        activeMesh = null;
      }
    };
    // Intentionally keyed on splat.id / splat.url / splat.format (opacity synced in separate effect)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splat.id, splat.url, splat.format]);

  // Sync opacity without reloading the splat
  useEffect(() => {
    if (splatMesh) {
      splatMesh.opacity = opacity;
    }
  }, [splatMesh, opacity]);

  // Sync external align changes (e.g., numeric inputs or Reset) to the THREE.Group
  useEffect(() => {
    const g = groupRef.current;
    if (!g || isGizmoDragging.current) return;
    g.position.set(align.position[0], align.position[1], align.position[2]);
    g.rotation.set(
      align.rotationDeg[0] * DEG2RAD,
      align.rotationDeg[1] * DEG2RAD,
      align.rotationDeg[2] * DEG2RAD,
      'XYZ'
    );
    g.scale.set(align.scale[0], align.scale[1], align.scale[2]);
  }, [align]);

  // Release orbit lock if gizmo unmounts mid-drag
  useEffect(() => {
    if (!gizmoEnabled && isGizmoDragging.current) {
      isGizmoDragging.current = false;
      onDragActiveChange(false);
    }
  }, [gizmoEnabled, onDragActiveChange]);

  const handleObjectChange = () => {
    const g = groupRef.current;
    if (!g) return;
    onAlignChange({
      position: [round2(g.position.x), round2(g.position.y), round2(g.position.z)],
      rotationDeg: [
        round2(g.rotation.x * RAD2DEG),
        round2(g.rotation.y * RAD2DEG),
        round2(g.rotation.z * RAD2DEG),
      ],
      scale: [
        Math.max(0.01, Math.min(50, round3(g.scale.x))),
        Math.max(0.01, Math.min(50, round3(g.scale.y))),
        Math.max(0.01, Math.min(50, round3(g.scale.z))),
      ],
    });
  };

  return (
    <>
      <group
        ref={(node) => {
          groupRef.current = node;
          if (node !== groupObj) setGroupObj(node);
        }}
      >
        {splatMesh && <primitive object={splatMesh} />}
      </group>

      {gizmoEnabled && groupObj && (
        <TransformControls
          object={groupObj}
          mode={gizmoMode}
          size={0.85}
          onMouseDown={() => {
            isGizmoDragging.current = true;
            onDragActiveChange(true);
          }}
          onMouseUp={() => {
            isGizmoDragging.current = false;
            onDragActiveChange(false);
            handleObjectChange();
          }}
          onObjectChange={handleObjectChange}
        />
      )}
    </>
  );
}
