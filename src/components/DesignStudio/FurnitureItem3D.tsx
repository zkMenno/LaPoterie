import { memo, useEffect, useMemo, useState } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ThreeEvent } from '@react-three/fiber';
import type { HouseMeta, PlacedItem } from '../../types';
import { getCeilingInfoAt } from './snapping';
import { getFinishPbrMaps } from '../../lib/proceduralTextures';

/** Wood-grain finish used on PAX wardrobe doors (the same rift-cut oak veneer as the kitchen option). */
const PAX_WOOD_FINISH_ID = 'kitchen-natural-oak';
import { buildFurnitureModel, isKitchenCabinetItem, setFurnitureBevels } from '../../lib/furnitureMeshes';
import { mergeGroupByMaterial } from '../../lib/mergeGroupByMaterial';
import { getPerfProfile } from '../../lib/perfProfile';
import { useQuality } from '../../lib/qualityState';

// One parsed copy per model URL, shared by every placed item that uses it (two IKEA chairs
// download and parse once). Items get a clone: geometry and materials stay shared.
// Kept for the visit: a handful of models, and dropping one would only re-download it.
const glbCache = new Map<string, Promise<THREE.Group>>();
/** Models already parsed: a remounted item (moved to another room's bake) shows it in its first frame. */
const glbReady = new Map<string, THREE.Group>();

function loadGlbOnce(url: string): Promise<THREE.Group> {
  let p = glbCache.get(url);
  if (!p) {
    p = new GLTFLoader().loadAsync(url).then((gltf) => {
      gltf.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      glbReady.set(url, gltf.scene);
      return gltf.scene;
    });
    // A failed load may succeed later (network blip): don't cache the failure.
    p.catch(() => glbCache.delete(url));
    glbCache.set(url, p);
  }
  return p;
}

function useOptionalGlb(modelUrl?: string): THREE.Group | null {
  const [scene, setScene] = useState<THREE.Group | null>(() => {
    const ready = modelUrl ? glbReady.get(modelUrl) : undefined;
    return ready ? ready.clone(true) : null;
  });

  useEffect(() => {
    if (!modelUrl) {
      setScene(null);
      return;
    }
    let active = true;
    loadGlbOnce(modelUrl).then(
      (source) => {
        if (active) setScene(source.clone(true));
      },
      () => {
        if (active) setScene(null);
      }
    );
    return () => {
      active = false;
      setScene(null);
    };
  }, [modelUrl]);

  return scene;
}

function GlbFurnitureMesh({
  scene,
  widthM,
  depthM,
  heightM,
  mountType,
  modelRotationY,
}: {
  scene: THREE.Group;
  widthM: number;
  depthM: number;
  heightM: number;
  mountType: 'floor' | 'wall' | 'ceiling';
  modelRotationY: number;
}) {
  const layout = useMemo(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxModelDim = Math.max(size.x, size.y, size.z, 0.001);
    const maxTargetDim = Math.max(widthM, depthM, heightM, 0.05);
    // Uniform scaling by largest dimension prevents squashing when AI 3D front axis differs
    const scale = maxTargetDim / maxModelDim;

    const offsetX = -center.x * scale;
    const offsetZ = -center.z * scale;
    let offsetY = -box.min.y * scale; // Floor: ground bottom at Y=0
    if (mountType === 'wall') {
      offsetY = -center.y * scale; // Wall: vertically centered
    } else if (mountType === 'ceiling') {
      offsetY = -box.max.y * scale; // Ceiling: hang from top anchor
    }

    return { scale, offset: [offsetX, offsetY, offsetZ] as [number, number, number] };
  }, [scene, widthM, depthM, heightM, mountType]);

  return (
    <group rotation={[0, modelRotationY, 0]}>
      <primitive
        object={scene}
        scale={[layout.scale, layout.scale, layout.scale]}
        position={layout.offset}
      />
    </group>
  );
}

function useOptionalTexture(imageUrl: string): THREE.Texture | null {
  const [tex, setTex] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!imageUrl) {
      setTex(null);
      return;
    }
    let active = true;
    const loader = new THREE.TextureLoader();
    loader.load(
      imageUrl,
      (loaded) => {
        if (!active) {
          loaded.dispose();
          return;
        }
        loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.needsUpdate = true;
        setTex(loaded);
      },
      undefined,
      () => {
        if (active) setTex(null);
      }
    );
    return () => {
      active = false;
      setTex((prev) => {
        prev?.dispose();
        return null;
      });
    };
  }, [imageUrl]);

  return tex;
}

interface FurnitureItem3DProps {
  item: PlacedItem;
  house: HouseMeta;
  isSelected: boolean;
  canEdit: boolean;
  isDragging: boolean;
  dragHint: string | null;
  measureMode?: boolean;

  kitchenFinishId?: string | null;
  onSelect: (item: PlacedItem) => void;
  onStartDrag: (item: PlacedItem, e: ThreeEvent<PointerEvent>) => void;
  onMeasurePick?: (pt: THREE.Vector3) => void;
  onMeasureHover?: (pt: THREE.Vector3) => void;
}

export const FurnitureItem3D = memo(function FurnitureItem3D({
  item,
  house,
  isSelected,
  canEdit,
  isDragging,
  dragHint,
  measureMode = false,

  kitchenFinishId = null,
  onSelect,
  onStartDrag,
  onMeasurePick,
  onMeasureHover,
}: FurnitureItem3DProps) {
  const w = item.widthCm / 100;
  const d = item.depthCm / 100;
  const h = item.heightCm / 100;
  const dropM = item.dropCm / 100;
  const texture = useOptionalTexture(item.imageUrl);
  const glbScene = useOptionalGlb(!item.isPlanar ? item.modelUrl : undefined);
  // Rounded edges come and go with the adaptive quality ladder (lib/qualityState.ts).
  const { bevels } = useQuality();

  const ceilingInfo = useMemo(
    () => (item.mountType === 'ceiling' ? getCeilingInfoAt(house, item.x, item.z) : null),
    [house, item.mountType, item.x, item.z]
  );

  // IKEA PAX wardrobes get an oak wood-grain door finish (Menno 16/12: "some kind of wood grain finish").
  const isPaxWardrobe = (item.catalogItemId === 'wardrobe' || item.catalogItemId === 'coat-closet') && /\bpax\b/i.test(item.name ?? '');
  const effectiveFinishId = isPaxWardrobe ? PAX_WOOD_FINISH_ID : kitchenFinishId;
  const kitchenPbr = useMemo(() => {
    if (isPaxWardrobe) return getFinishPbrMaps(PAX_WOOD_FINISH_ID);
    if (!kitchenFinishId || !isKitchenCabinetItem(item)) return null;
    return getFinishPbrMaps(kitchenFinishId);
  }, [isPaxWardrobe, kitchenFinishId, item.catalogItemId, item.category, item.shape]);

  const effectiveDropCm =
    item.mountType === 'ceiling' && item.ceilingMount === 'pendant' ? item.dropCm : 0;
  const slopeRollZ = ceilingInfo?.slopeRollZ ?? 0;
  const ceilingRotationY = item.mountType === 'ceiling' ? item.rotationY : 0;

  // Build & cache rich multi-part procedural model (skipped when a custom GLB override is loaded)
  const proceduralModel = useMemo(() => {
    if (glbScene) return null;
    setFurnitureBevels(bevels);
    return buildFurnitureModel({
      catalogItemId: item.catalogItemId,
      name: item.name,
      category: item.category,
      shape: item.shape,
      mountType: item.mountType,
      ceilingMount: item.ceilingMount,
      widthCm: item.widthCm,
      depthCm: item.depthCm,
      heightCm: item.heightCm,
      dropCm: effectiveDropCm,
      color: item.color,
      texture,
      kitchenFinishId: effectiveFinishId,
      kitchenPbr,
      slopeRollZ,
      ceilingRotationY,
    });
  }, [
    glbScene,
    bevels,
    item.catalogItemId,
    item.name,
    item.category,
    item.shape,
    item.mountType,
    item.ceilingMount,
    item.widthCm,
    item.depthCm,
    item.heightCm,
    effectiveDropCm,
    item.color,
    texture,
    effectiveFinishId,
    kitchenPbr,
    slopeRollZ,
    ceilingRotationY,
  ]);

  // Merge sub-meshes by material to cut draw calls 6x-10x per furniture piece
  const mergedModel = useMemo(() => {
    if (!proceduralModel) return null;
    const perf = getPerfProfile();
    return mergeGroupByMaterial(proceduralModel.group, { castShadow: !perf.isLowEnd });
  }, [proceduralModel]);

  // Reference-counted GPU disposal on change/unmount (safe under React 19 StrictMode)
  useEffect(() => {
    if (!proceduralModel) return;
    proceduralModel.retain();
    return () => {
      proceduralModel.dispose();
    };
  }, [proceduralModel]);

  useEffect(() => {
    if (!mergedModel) return;
    return () => {
      mergedModel.dispose();
    };
  }, [mergedModel]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return;
    e.stopPropagation();
    if (measureMode) {
      onMeasurePick?.(e.point.clone());
      return;
    }
    onSelect(item);
  };

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (measureMode || !canEdit || item.isLocked) return;
    e.stopPropagation();
    onSelect(item);
    onStartDrag(item, e);
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!measureMode || !onMeasureHover) return;
    e.stopPropagation();
    onMeasureHover(e.point.clone());
  };

  // Selection highlight & dragging ghost box center & size
  const selectionBox = useMemo(() => {
    if (item.mountType === 'ceiling') {
      const isPendant = item.ceilingMount === 'pendant';
      const cy = isPendant ? -Math.max(0.05, dropM) - h / 2 : -h / 2;
      return { cy, sx: w + 0.04, sy: h + 0.04, sz: d + 0.04 };
    }
    if (item.mountType === 'wall') {
      return { cy: 0, sx: w + 0.04, sy: h + 0.04, sz: d + 0.04 };
    }
    return { cy: h / 2, sx: w + 0.04, sy: h + 0.04, sz: d + 0.04 };
  }, [item.mountType, item.ceilingMount, dropM, w, h, d]);

  // Rugs and other flat floor items sit 1 cm above the room floor-finish overlay (y 0.045, polygon offset −2): at 0.04 the
  // tiled overlay won the depth test far away and the rugs seemed to "fade in" as you walked closer (House 11, Menno 16/12).
  const PLANAR_FLOOR_MIN_Y = 0.055;
  const posY =
    item.mountType === 'ceiling' && ceilingInfo
      ? ceilingInfo.ceilingY
      : item.isPlanar && item.mountType === 'floor'
        ? Math.max(item.y, PLANAR_FLOOR_MIN_Y)
        : item.y;
  const groupRotation: [number, number, number] =
    item.mountType === 'ceiling' ? [0, 0, 0] : [0, item.rotationY, 0];

  return (
    <group
      position={[item.x, posY, item.z]}
      rotation={groupRotation}
      // A selected or dragged item draws live, outside its room's baked furniture (HouseFurnitureLayer).
      userData={{ noMerge: isSelected || isDragging }}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
    >
      {/* Mirror flips the model along its own width axis (local X). Three.js flips face winding for negative scale. */}
      <group scale={[item.mirrored ? -1 : 1, 1, 1]}>
      {glbScene ? (
        <GlbFurnitureMesh
          scene={glbScene}
          widthM={w}
          depthM={d}
          heightM={h}
          mountType={item.mountType}
          modelRotationY={item.modelRotationY ?? 0}
        />
      ) : mergedModel ? (
        <primitive object={mergedModel.group} />
      ) : null}
      </group>

      {/* Selection wireframe / dragging ghost highlight box */}
      {(isSelected || isDragging) && (
        <mesh position={[0, selectionBox.cy, 0]}>
          <boxGeometry args={[selectionBox.sx, selectionBox.sy, selectionBox.sz]} />
          <meshBasicMaterial
            color={item.isLocked ? '#f59e0b' : '#10b981'}
            wireframe
            transparent
            opacity={isDragging ? 0.95 : 0.9}
          />
        </mesh>
      )}

      {/* Front marker: a flat arrow on the floor in front of the selected item (front = +Z for every model) */}
      {isSelected && item.mountType === 'floor' && !item.isPlanar && (
        <mesh position={[0, 0.012, d / 2 + 0.14]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]} renderOrder={2}>
          <circleGeometry args={[0.09, 3]} />
          <meshBasicMaterial color={item.isLocked ? '#f59e0b' : '#10b981'} transparent opacity={0.9} depthWrite={false} />
        </mesh>
      )}

      {/* Live drag or selection label */}
      {isDragging && dragHint && (
        <Html position={[0, selectionBox.cy + selectionBox.sy / 2 + 0.25, 0]} center zIndexRange={[30, 0]}>
          <div className="pointer-events-none px-2 py-1 rounded-lg bg-stone-900/92 text-white text-[11px] font-medium whitespace-nowrap shadow-md border border-emerald-400/50">
            {dragHint}
          </div>
        </Html>
      )}
    </group>
  );
});
