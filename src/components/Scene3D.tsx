import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { itemDragLock } from '../lib/itemDragLock';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html, Line, OrbitControls, Sky, useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { PerfProbe } from './PerfProbe';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type {
  CameraFlightTarget,
  CameraMode,
  CameraSnapshot,
  CatalogItem,
  DroneCapture,
  HouseMeta,
  Parcel,
  PlacedItem,
  SitePayload,
  SplatAlign,
  SplatCapture,
  SplatGizmoMode,
  TerrainData,
} from '../types';
import { computeSunVector, type SunState } from './SunControls';
import { HouseFurnitureLayer } from './DesignStudio/HouseFurnitureLayer';
import { worldToHouseLocal } from './DesignStudio/snapping';
import { createHamletGroundTexture } from '../lib/hamletGroundTexture';
import { HamletBuildings, HamletVegetation, HamletWater } from './HamletContext3D';
import { SiteEnvironment } from './SiteEnvironment';
import { MergeStatic } from './MergeStatic';
import { KeepHiddenShadows, OutdoorOnly } from './OutdoorCulling';
import { AdaptiveQuality, PostEffects, SceneEnvironment, postFxEnabledAtStart } from './RenderQuality';
import { MeasureOverlay3D } from './MeasureOverlay3D';
import type { MeasurementLine, MeasurementPoint } from '../lib/snapAndMeasure';
import { getPerfProfile, isDesktopGpuTier } from '../lib/perfProfile';
import { bootFinished, useQualityDpr } from '../lib/qualityState';
import {
  isEmbankmentFaceTriangle,
  sampleTerrainHeight,
  snapGroundVertexWithLine,
} from '../../server/lib/terrainHeight';

import { GardenLayer3D } from './GardenLayer3D';
import type { GardenCatalogItem, GardenItem } from '../api';

const SplatLayer = lazy(() => import('./SplatLayer').then((m) => ({ default: m.SplatLayer })));
const EMPTY_TREES: never[] = [];
const EMPTY_ITEMS: PlacedItem[] = [];
const EMPTY_FINISHES: RoomFinishRecord[] = [];
/** House 9 windows & doors: painted wood, "Bleu RAL 5015" (PCMI.4 notice descriptive). sRGB approximation. */
const H9_JOINERY_RAL5015 = '#2271b3';
const _walkForward = new THREE.Vector3();
const _walkRight = new THREE.Vector3();
const _walkMove = new THREE.Vector3();
const _walkDir = new THREE.Vector3();
import { buildHousePads, distToLocalRect, sampleGradedTerrainY } from '../lib/groundGrading';
import { house9MainRoof } from '../lib/house9Roof';
import {
  buildHouseCollisionMap,
  doorwaysNear,
  findNearestDoorway,
  doorDestinationLabel,
  houseLocalXZToWorld,
  noteManualDoorToggle,
  stepAutoDoors,
  type AutoDoorState,
  locateWalkerRoom,
  resolveWorldWalkCollision,
  type Doorway2D,
  type HouseCollisionMap,
  worldSegmentClear,
} from '../lib/wallCollision';
import {
  cycleLeaf,
  findLeafNode,
  getLeafStep,
  leafActionLabel,
  leafPose,
  leafRegistry,
  type WindowLeafMotion,
} from '../lib/windowLeaves';
import {
  HouseInteriorLights,
  computeInteriorLightFactor,
  type InteriorLightMode,
} from './InteriorLights';
import type { WalkerPose } from './WalkMinimap';
import type { JoystickInput, NearbyDoorPrompt } from './WalkthroughHud';
import { getFinishPbrMaps, getHouseTextureLibrary, type PbrMaterialMaps } from '../lib/proceduralTextures';
import { isExteriorRoom, type RoomFinishRecord } from '../lib/finishCatalog';
import { getNavAxes, hasActiveNavInput, navInput, setCameraAzimuthDeg } from '../lib/navInput';
import { fixtureDragOver, fixtureWallClick, getFixtureState, useFixtureState } from '../lib/wallFixtures';

THREE.ImageLoader.prototype.setWithCredentials?.(true);
THREE.FileLoader.prototype.setWithCredentials?.(true);

export type FocusTarget = 'site' | 'house9' | 'house11';

/**
 * Core ground photo: IGN BD ORTHO 20 cm merged with the latest drone orthophoto
 * (scripts/build-ground-texture.py). Covers X,Z in [-205, 205] m.
 * The drone capture baked into it is not drawn again as an overlay.
 */
const CORE_GROUND_URL_HI = '/protected/drone/ground-core-10cm.jpg';
const CORE_GROUND_URL_LO = '/protected/drone/ground-core-20cm.jpg';
const CORE_GROUND_BAKED_CAPTURE_ID = '2026-07-clean';

/** The one ground-height function (IGN grid + embankments), shared with every scene layer. */
export function sampleTerrainY(terrain: TerrainData, x: number, z: number): number {
  return sampleTerrainHeight(terrain, x, z);
}

function getFloorYAt(x: number, z: number, houses: HouseMeta[], terrain: TerrainData): number {
  for (const h of houses) {
    const dx = x - h.placement.x;
    const dz = z - h.placement.z;
    const rad = (h.placement.rotationDeg * Math.PI) / 180;
    const lx = dx * Math.cos(rad) - dz * Math.sin(rad);
    const lz = dx * Math.sin(rad) + dz * Math.cos(rad);
    const inside = h.id === 9
      ? lx >= -11.6 && lx <= 8.5 && lz >= -7.3 && lz <= 7.3
      : (lx >= -12.0 && lx <= 12.0 && lz >= -8.2 && lz <= 8.2) ||
        (lx >= -4.3 && lx <= 7.3 && lz >= 8.0 && lz <= 14.3);
    if (inside) {
      return sampleTerrainY(terrain, h.placement.x, h.placement.z) + h.placement.yOffsetAboveTerrain + 0.04;
    }
  }
  return sampleTerrainY(terrain, x, z);
}


/**
 * Generates non-uniform 1D coordinates: crisp 1.5m spacing across the immediate
 * House 9 & 11 excavation pads, 3m across the core site, and 12m across the outer 550m landscape.
 */
/** Adds one ground triangle unless it lies on a bank face (the retaining wall draws those). */
function pushGroundTriangle(indices: number[], lines: Uint8Array, i0: number, i1: number, i2: number) {
  if (isEmbankmentFaceTriangle(lines[i0], lines[i1], lines[i2])) return;
  indices.push(i0, i1, i2);
}

/** East edge of the 1.5 m terrain grid. Must cover the bank's east end (neighbours' driveway, x ≈ 83),
 *  because the bank's vertex snapping needs mesh edges shorter than EMBANKMENT_SNAP_ZONE_M. */
const FINE_TERRAIN_MAX_X = 88;

export type PlanLabelMode = 'hover' | 'all' | 'off';

function buildAdaptiveAxis(
  minVal: number,
  maxVal: number,
  coreMin: number,
  coreMax: number,
  ultraMin?: number,
  ultraMax?: number
): number[] {
  const coords: number[] = [];
  const pushSpan = (a: number, b: number, step: number) => {
    for (let v = a; v < b - 0.01; v += step) coords.push(v);
  };
  const c0 = Math.max(minVal, coreMin);
  const c1 = Math.min(maxVal, coreMax);
  pushSpan(minVal, c0, 12);
  if (ultraMin !== undefined && ultraMax !== undefined) {
    const u0 = Math.max(c0, ultraMin);
    const u1 = Math.min(c1, ultraMax);
    pushSpan(c0, u0, 3);
    pushSpan(u0, u1, 1.5);
    pushSpan(u1, c1, 3);
  } else {
    pushSpan(c0, c1, 3);
  }
  pushSpan(c1, maxVal, 12);
  coords.push(maxVal);
  return coords;
}

function BaseTerrainLayer({
  site,
  isWinter,
  onGroundClick,
  onGroundHover,
}: {
  site: SitePayload;
  isWinter: boolean;
  onGroundClick?: (pt: THREE.Vector3) => void;
  onGroundHover?: (pt: THREE.Vector3) => void;
}) {
  const { terrain, houses, siteContext, siteConfig } = site;
  const perf = getPerfProfile();

  // Instant procedural fallback texture while the real IGN BD ORTHO 20cm JPEGs load
  const fallbackTexture = useMemo(
    () =>
      createHamletGroundTexture({
        terrain,
        fields: siteContext.fields ?? [],
        woodlands: siteContext.woodlands ?? [],
        hedgerows: siteContext.hedgerows ?? [],
        roads: siteContext.roads ?? [],
        water: siteContext.water ?? [],
        neighbors: siteContext.neighbors ?? [],
        parcels: siteConfig.parcels ?? [],
        isWinter,
      }),
    [terrain, siteContext, siteConfig.parcels, isWinter]
  );

  const [ignOuterTex, setIgnOuterTex] = useState<THREE.Texture | null>(null);
  const [ignInnerTex, setIgnInnerTex] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    let alive = true;
    const loader = new THREE.TextureLoader();
    let loadedOuter: THREE.Texture | null = null;
    let loadedInner: THREE.Texture | null = null;

    loader.load(
      '/protected/drone/ign-ortho-1100m.jpg',
      (tex) => {
        if (!alive) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = perf.anisotropy;
        tex.needsUpdate = true;
        loadedOuter = tex;
        setIgnOuterTex(tex);
      },
      undefined,
      () => {
        // Keep procedural fallback if IGN ortho is unavailable
      }
    );

    // Inner ring: the 20 cm photo first (2048², ~22 MB GPU memory) for every device. High-tier
    // GPUs swap to the 10 cm photo (4096², ~89 MB) once the boot screen is gone, so it never
    // delays the first picture. Integrated GPUs and phones keep the 20 cm photo.
    let upgradeTimer = 0;
    const loadInner = (url: string, then?: () => void) =>
      loader.load(
        url,
        (tex) => {
          if (!alive) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = perf.anisotropy;
          tex.needsUpdate = true;
          const previous = loadedInner;
          loadedInner = tex;
          setIgnInnerTex(tex);
          // Let the new texture reach the GPU before the old one goes.
          if (previous) window.setTimeout(() => previous.dispose(), 1000);
          then?.();
        },
        undefined,
        () => {
          // Optional inner ring: the procedural texture stays.
        }
      );
    loadInner(CORE_GROUND_URL_LO, () => {
      if (!isDesktopGpuTier(perf.tier)) return;
      const waitForBoot = () => {
        if (!alive) return;
        if (bootFinished()) loadInner(CORE_GROUND_URL_HI);
        else upgradeTimer = window.setTimeout(waitForBoot, 1000);
      };
      waitForBoot();
    });

    return () => {
      alive = false;
      window.clearTimeout(upgradeTimer);
      loadedOuter?.dispose();
      loadedInner?.dispose();
    };
  }, [perf.anisotropy, perf.tier]);

  const geometry = useMemo(() => {
    // 1.5 m zone covers both house pads and the whole roadside bank (x up to ~84, z down to ~-97).
    const xs = buildAdaptiveAxis(terrain.minX, terrain.maxX, -200, 200, -45, FINE_TERRAIN_MAX_X);
    const zs = buildAdaptiveAxis(terrain.minZ, terrain.maxZ, -200, 200, -100, 30);
    const cols = xs.length;
    const rows = zs.length;
    const spanX = terrain.maxX - terrain.minX;
    const spanZ = terrain.maxZ - terrain.minZ;
    const pads = buildHousePads(houses, terrain);

    const positions = new Float32Array(cols * rows * 3);
    const uvs = new Float32Array(cols * rows * 2);
    const lines = new Uint8Array(cols * rows);

    for (let r = 0; r < rows; r++) {
      const z = zs[r];
      for (let c = 0; c < cols; c++) {
        const [x, sz, line] = snapGroundVertexWithLine(terrain, xs[c], z);
        const idx = r * cols + c;
        lines[idx] = line;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = sampleGradedTerrainY(terrain, x, sz, pads);
        positions[idx * 3 + 2] = sz;
        uvs[idx * 2] = (x - terrain.minX) / spanX;
        uvs[idx * 2 + 1] = 1 - (sz - terrain.minZ) / spanZ;
      }
    }

    const indices: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        pushGroundTriangle(indices, lines, a, d, b);
        pushGroundTriangle(indices, lines, b, d, e);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }, [terrain, houses]);

  // High-resolution 410m x 410m (20 cm/px) IGN BD ORTHO mesh draped cleanly beneath the drone photo
  const innerOrthoGeometry = useMemo(() => {
    const minX = -205;
    const maxX = 205;
    const minZ = -205;
    const maxZ = 205;
    // Same 1.5 m / 3 m spacing as the base terrain, so it follows house pads and the roadside bank.
    const xs = buildAdaptiveAxis(minX, maxX, minX, maxX, -45, FINE_TERRAIN_MAX_X);
    const zs = buildAdaptiveAxis(minZ, maxZ, minZ, maxZ, -100, 30);
    const cols = xs.length;
    const rows = zs.length;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;
    const pads = buildHousePads(houses, terrain);

    const positions = new Float32Array(cols * rows * 3);
    const uvs = new Float32Array(cols * rows * 2);
    const lines = new Uint8Array(cols * rows);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const [x, z, line] = snapGroundVertexWithLine(terrain, xs[c], zs[r]);
        const idx = r * cols + c;
        lines[idx] = line;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = sampleGradedTerrainY(terrain, x, z, pads) + 0.016;
        positions[idx * 3 + 2] = z;
        uvs[idx * 2] = (x - minX) / spanX;
        uvs[idx * 2 + 1] = 1 - (z - minZ) / spanZ;
      }
    }

    const indices: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        pushGroundTriangle(indices, lines, a, d, b);
        pushGroundTriangle(indices, lines, b, d, e);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }, [terrain, houses]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      innerOrthoGeometry.dispose();
    };
  }, [geometry, innerOrthoGeometry]);

  return (
    <>
      <mesh
        geometry={geometry}
        receiveShadow
        onClick={
          onGroundClick
            ? (e: ThreeEvent<MouseEvent>) => {
                if (e.delta > 5 || e.button !== 0) return;
                e.stopPropagation();
                onGroundClick(e.point.clone());
              }
            : undefined
        }
        onPointerMove={
          onGroundHover
            ? (e: ThreeEvent<PointerEvent>) => {
                onGroundHover(e.point.clone());
              }
            : undefined
        }
      >
        <meshStandardMaterial map={ignOuterTex ?? fallbackTexture} roughness={0.96} metalness={0.0} />
      </mesh>
      {ignInnerTex && (
        <mesh
          geometry={innerOrthoGeometry}
          receiveShadow
          renderOrder={0}
          onClick={
            onGroundClick
              ? (e: ThreeEvent<MouseEvent>) => {
                  if (e.delta > 5 || e.button !== 0) return;
                  e.stopPropagation();
                  onGroundClick(e.point.clone());
                }
              : undefined
          }
          onPointerMove={
            onGroundHover
              ? (e: ThreeEvent<PointerEvent>) => {
                  onGroundHover(e.point.clone());
                }
              : undefined
          }
        >
          <meshStandardMaterial
            map={ignInnerTex}
            roughness={0.96}
            metalness={0.0}
            polygonOffset
            polygonOffsetFactor={-0.5}
          />
        </mesh>
      )}
    </>
  );
}

/**
 * Cleanly bounded drone-photo mesh draped strictly over the drone capture's
 * ~200m x 150m footprint so edges never stretch across the 550m landscape.
 */
function DroneOverlayMesh({
  terrain,
  drone,
  houses,
  opacity = 1,
  renderOrder = 1,
  onGroundClick,
  onGroundHover,
}: {
  terrain: TerrainData;
  drone: DroneCapture;
  houses: HouseMeta[];
  opacity?: number;
  renderOrder?: number;
  onGroundClick?: (pt: THREE.Vector3) => void;
  onGroundHover?: (pt: THREE.Vector3) => void;
}) {
  const texture = useTexture(drone.url);

  useEffect(() => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
  }, [texture]);

  const { x: dx, z: dz, widthM, heightM, rotationDeg } = drone.align;

  const geometry = useMemo(() => {
    const segX = 112;
    const segZ = 84;
    const cols = segX + 1;
    const rows = segZ + 1;
    const rad = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const pads = buildHousePads(houses, terrain);

    const positions = new Float32Array(cols * rows * 3);
    const uvs = new Float32Array(cols * rows * 2);
    const lines = new Uint8Array(cols * rows);

    for (let r = 0; r < rows; r++) {
      const v = r / segZ; // 0 = bottom (south), 1 = top (north)
      const rz = (0.5 - v) * heightM;
      for (let c = 0; c < cols; c++) {
        const u = c / segX; // 0 = left (west), 1 = right (east)
        const rx = (u - 0.5) * widthM;
        const [wx, wz, line] = snapGroundVertexWithLine(terrain, dx + rx * cos - rz * sin, dz + rx * sin + rz * cos);
        // UV from the (possibly snapped) world point, so the photo stays put where vertices move.
        const lx = (wx - dx) * cos + (wz - dz) * sin;
        const lz = -(wx - dx) * sin + (wz - dz) * cos;
        const idx = r * cols + c;
        lines[idx] = line;
        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = sampleGradedTerrainY(terrain, wx, wz, pads) + 0.04;
        positions[idx * 3 + 2] = wz;
        uvs[idx * 2] = Math.min(1, Math.max(0, lx / widthM + 0.5));
        uvs[idx * 2 + 1] = Math.min(1, Math.max(0, 0.5 - lz / heightM));
      }
    }

    const indices: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        // Note: rz decreases as r increases, so (a, b, d) faces +Y
        pushGroundTriangle(indices, lines, a, b, d);
        pushGroundTriangle(indices, lines, b, e, d);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }, [terrain, dx, dz, widthM, heightM, rotationDeg, houses]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const isBlended = opacity < 0.995;

  return (
    <mesh
      geometry={geometry}
      receiveShadow
      renderOrder={renderOrder}
      onClick={
        onGroundClick
          ? (e: ThreeEvent<MouseEvent>) => {
              if (e.delta > 5 || e.button !== 0) return;
              e.stopPropagation();
              onGroundClick(e.point.clone());
            }
          : undefined
      }
      onPointerMove={
        onGroundHover
          ? (e: ThreeEvent<PointerEvent>) => {
              onGroundHover(e.point.clone());
            }
          : undefined
      }
    >
      <meshStandardMaterial
        map={texture}
        roughness={0.95}
        metalness={0.0}
        transparent={isBlended}
        opacity={opacity}
        depthWrite={!isBlended}
        polygonOffset
        polygonOffsetFactor={-renderOrder * 2}
        polygonOffsetUnits={-renderOrder * 2}
      />
    </mesh>
  );
}

function DroneOverlayCrossfade({
  terrain,
  captures,
  houses,
  timelinePos,
  onGroundClick,
  onGroundHover,
}: {
  terrain: TerrainData;
  captures: DroneCapture[];
  houses: HouseMeta[];
  timelinePos: number;
  onGroundClick?: (pt: THREE.Vector3) => void;
  onGroundHover?: (pt: THREE.Vector3) => void;
}) {
  // Load drone captures lazily as the timeline selects them instead of preloading all 4 (~64 MB VRAM)
  if (captures.length === 0) return null;

  const maxIdx = captures.length - 1;
  const clamped = Math.max(0, Math.min(maxIdx, timelinePos));
  const idxA = Math.floor(clamped);
  const idxB = Math.min(maxIdx, idxA + 1);
  const blend = clamped - idxA;

  const captureA = captures[idxA];
  const captureB = captures[idxB];
  // The baked capture is already in the core ground photo: draw only the other one, faded.
  const bakedA = captureA.id === CORE_GROUND_BAKED_CAPTURE_ID;
  const bakedB = captureB.id === CORE_GROUND_BAKED_CAPTURE_ID;

  if (blend >= 0.995 || idxA === idxB) {
    const active = blend >= 0.995 ? captureB : captureA;
    if (active.id === CORE_GROUND_BAKED_CAPTURE_ID) return null;
    return (
      <Suspense fallback={null}>
        <DroneOverlayMesh
          terrain={terrain}
          drone={active}
          houses={houses}
          opacity={1}
          renderOrder={1}
          onGroundClick={onGroundClick}
        />
      </Suspense>
    );
  }

  if (bakedA || bakedB) {
    const other = bakedA ? captureB : captureA;
    const opacity = bakedA ? blend : 1 - blend;
    if (other.id === CORE_GROUND_BAKED_CAPTURE_ID || opacity <= 0.005) return null;
    return (
      <Suspense fallback={null}>
        <DroneOverlayMesh terrain={terrain} drone={other} houses={houses} opacity={opacity} renderOrder={1} />
      </Suspense>
    );
  }

  return (
    <>
      <Suspense fallback={null}>
        <DroneOverlayMesh
          terrain={terrain}
          drone={captureA}
          houses={houses}
          opacity={1}
          renderOrder={1}
          onGroundClick={onGroundClick}
        />
      </Suspense>
      {blend > 0.005 && (
        <Suspense fallback={null}>
          <DroneOverlayMesh
            terrain={terrain}
            drone={captureB}
            houses={houses}
            opacity={blend}
            renderOrder={2}
          />
        </Suspense>
      )}
    </>
  );
}

function TechnicalOverlay({ house, baseY }: { house: HouseMeta; baseY: number }) {
  const url = house.id === 9 ? '/protected/overlays/house9-electrical.png' : '/protected/overlays/house11-plumbing.png';
  const tex = useTexture(url);
  useEffect(() => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
  }, [tex]);

  const ov = house.techOverlay ?? (
    house.id === 9
      ? { width: 23.03, depth: 20.55, offsetX: -2.01, offsetZ: -2.01, rotationDeg: 0 }
      : { width: 42.01, depth: 29.7, offsetX: 4.67, offsetZ: 0.76, rotationDeg: 0 }
  );
  const rotZ = ((ov.rotationDeg ?? 0) * Math.PI) / 180;

  return (
    <mesh position={[ov.offsetX, baseY + 0.12, ov.offsetZ]} rotation={[-Math.PI / 2, 0, rotZ]}>
      <planeGeometry args={[ov.width, ov.depth]} />
      <meshBasicMaterial map={tex} transparent opacity={0.78} depthWrite={false} />
    </mesh>
  );
}

function ParcelOutlines({ parcels, terrain }: { parcels: Parcel[]; terrain: TerrainData }) {
  const polylines = useMemo(() => {
    const edgeKey = (a: [number, number], b: [number, number]) => {
      const k1 = `${a[0].toFixed(2)},${a[1].toFixed(2)}`;
      const k2 = `${b[0].toFixed(2)},${b[1].toFixed(2)}`;
      return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    };

    // Count shared edges among House 9 parcels (plot 9A + plot 9B) so the internal diagonal line is omitted
    const h9EdgeCounts = new Map<string, number>();
    for (const p of parcels) {
      if (p.houseId !== 9) continue;
      for (let i = 0; i < p.points.length - 1; i++) {
        const k = edgeKey(p.points[i], p.points[i + 1]);
        h9EdgeCounts.set(k, (h9EdgeCounts.get(k) ?? 0) + 1);
      }
    }

    const lines: { key: string; color: string; pts: [number, number, number][] }[] = [];
    for (const p of parcels) {
      const color = p.houseId === 9 ? '#10b981' : '#f59e0b';
      if (p.houseId !== 9) {
        lines.push({
          key: p.id,
          color,
          pts: p.points.map(([x, z]) => [x, sampleTerrainY(terrain, x, z) + 0.25, z]),
        });
        continue;
      }
      // Split House 9 parcel into contiguous outer-perimeter chains, skipping shared diagonal segments
      let current: [number, number, number][] = [];
      let segIdx = 0;
      for (let i = 0; i < p.points.length - 1; i++) {
        const a = p.points[i];
        const b = p.points[i + 1];
        const isSharedInternal = (h9EdgeCounts.get(edgeKey(a, b)) ?? 0) > 1;
        if (isSharedInternal) {
          if (current.length >= 2) {
            lines.push({ key: `${p.id}-${segIdx++}`, color, pts: current });
          }
          current = [];
        } else {
          if (current.length === 0) {
            current.push([a[0], sampleTerrainY(terrain, a[0], a[1]) + 0.25, a[1]]);
          }
          current.push([b[0], sampleTerrainY(terrain, b[0], b[1]) + 0.25, b[1]]);
        }
      }
      if (current.length >= 2) {
        lines.push({ key: `${p.id}-${segIdx++}`, color, pts: current });
      }
    }
    return lines;
  }, [parcels, terrain]);

  return (
    <group>
      {polylines.map((l) => (
        <Line key={l.key} points={l.pts} color={l.color} lineWidth={2.5} />
      ))}
    </group>
  );
}

interface WallHole {
  c0: number;
  c1: number;
  y0: number;
  y1: number;
}

type CardinalSide = 'north' | 'south' | 'west' | 'east';

function pushTexturedQuad(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  n: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  uv3: [number, number]
) {
  const base = positions.length / 3;
  positions.push(...p0, ...p1, ...p2, ...p3);
  normals.push(...n, ...n, ...n, ...n);
  uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Checks whether a room side is an open-plan air gap (no wall) or a physical wall,
 * and returns any window/door openings to cut out of that wall face.
 */
function analyzeRoomSide(
  house: HouseMeta,
  room: HouseMeta['rooms'][number],
  side: CardinalSide
): { hasWall: boolean; isExterior: boolean; holes: WallHole[]; solidLength: number } {
  const [minX, minZ, maxX, maxZ] = room.bounds;
  const isHorizontal = side === 'north' || side === 'south';
  const coord = side === 'north' ? minZ : side === 'south' ? maxZ : side === 'west' ? minX : maxX;
  const spanMin = isHorizontal ? minX : minZ;
  const spanMax = isHorizontal ? maxX : maxZ;
  const spanLen = Math.max(0, spanMax - spanMin);

  // Known open-plan room transitions with no full partition wall
  if (house.id === 9 && room.id === 'piece-de-vie' && side === 'west') {
    return { hasWall: false, isExterior: false, holes: [], solidLength: 0 };
  }
  if (house.id === 9 && room.id === 'entree' && side === 'east') {
    return { hasWall: false, isExterior: false, holes: [], solidLength: 0 };
  }
  if (house.id === 11 && room.id === 'salon' && side === 'west') {
    return { hasWall: false, isExterior: false, holes: [], solidLength: 0 };
  }
  if (house.id === 11 && room.id === 'coin-tele' && side === 'east') {
    return { hasWall: false, isExterior: false, holes: [], solidLength: 0 };
  }

  // Determine whether this room side sits on an exterior facade of the house
  const isExterior =
    house.id === 9
      ? room.id === 'atelier'
        ? true
        : (side === 'north' && Math.abs(coord - -6.8) < 0.35) ||
          (side === 'south' && Math.abs(coord - 6.8) < 0.35) ||
          (side === 'west' && Math.abs(coord - -4.58) < 0.35) ||
          (side === 'east' && Math.abs(coord - 4.58) < 0.35)
      : (side === 'north' && (Math.abs(coord - -4.57) < 0.35 || Math.abs(coord - -6.17) < 0.35)) ||
        (side === 'south' && (Math.abs(coord - 4.39) < 0.35 || Math.abs(coord - 6.07) < 0.35)) ||
        (side === 'west' && Math.abs(coord - -10.02) < 0.35) ||
        (side === 'east' && Math.abs(coord - 10.02) < 0.35);

  const holes: WallHole[] = [];
  if (isExterior && house.openings) {
    for (const op of house.openings) {
      if (op.wall !== side) continue;
      const o0 = Math.max(spanMin, op.offset - op.width / 2 - 0.04);
      const o1 = Math.min(spanMax, op.offset + op.width / 2 + 0.04);
      if (o1 - o0 > 0.05) {
        holes.push({ c0: o0, c1: o1, y0: Math.max(0.04, op.sill), y1: op.sill + op.height + 0.04 });
      }
    }
  } else if (house.interiorWalls) {
    const wallAxis = isHorizontal ? 'x' : 'z';
    for (const iw of house.interiorWalls) {
      if (iw.axis !== wallAxis) continue;
      if (Math.abs(iw.fixedCoord - coord) > 0.25) continue;
      if (iw.maxC < spanMin + 0.1 || iw.minC > spanMax - 0.1) continue;
      for (const d of iw.doors ?? []) {
        const o0 = Math.max(spanMin, d.offset - d.width / 2 - 0.04);
        const o1 = Math.min(spanMax, d.offset + d.width / 2 + 0.04);
        if (o1 - o0 > 0.05) {
          holes.push({ c0: o0, c1: o1, y0: 0.04, y1: (d.height ?? 2.15) + 0.04 });
        }
      }
    }
  }

  holes.sort((a, b) => a.c0 - b.c0);
  const holeSpan = holes.reduce((acc, h) => acc + (h.c1 - h.c0), 0);
  return {
    hasWall: true,
    isExterior,
    holes,
    solidLength: Math.max(0, spanLen - holeSpan),
  };
}

/** Picks the primary architectural accent wall side for a room (largest solid wall area). */
export function pickAccentWallSide(house: HouseMeta, room: HouseMeta['rooms'][number]): CardinalSide {
  const order: CardinalSide[] = ['north', 'west', 'east', 'south'];
  let best: CardinalSide = 'north';
  let bestScore = -1;
  for (const side of order) {
    const info = analyzeRoomSide(house, room, side);
    if (!info.hasWall) continue;
    // Slight preference for windowless solid walls as feature walls
    const score = info.solidLength + (info.holes.length === 0 ? 0.6 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = side;
    }
  }
  return best;
}

function buildWallSidesGeometry(
  house: HouseMeta,
  room: HouseMeta['rooms'][number],
  sides: CardinalSide[]
): THREE.BufferGeometry | null {
  const [minX, minZ, maxX, maxZ] = room.bounds;
  const wallH =
    house.id === 9 && room.id === 'atelier'
      ? (house.dimensions?.atelier?.eaveHeight ?? 2.75) - 0.02
      : (house.dimensions?.wallHeight ?? 2.8) - 0.02;
  const floorY = 0.045;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const side of sides) {
    const info = analyzeRoomSide(house, room, side);
    if (!info.hasWall) continue;

    // Room bounds are interior wall faces in both houses (House 9 EXE-3; House 11 since the Plan RDC A3_12
    // centimetre audit), so the finish panel sits just proud of the plaster. The old 6.8 cm House 11 inset
    // left tiles floating in front of the wall and hid wall-mounted mirrors.
    const inset = info.isExterior ? 0.025 : 0.012;
    const isHoriz = side === 'north' || side === 'south';
    const cStart = (isHoriz ? minX : minZ) + 0.05;
    const cEnd = (isHoriz ? maxX : maxZ) - 0.05;
    if (cEnd - cStart < 0.08) continue;

    const addRect = (c0: number, c1: number, y0: number, y1: number) => {
      if (c1 - c0 < 0.03 || y1 - y0 < 0.03) return;
      const u0 = c0 - cStart;
      const u1 = c1 - cStart;
      const v0 = y0 - floorY;
      const v1 = y1 - floorY;

      if (side === 'north') {
        const z = minZ + inset;
        pushTexturedQuad(
          positions, normals, uvs, indices,
          [c0, y0, z], [c1, y0, z], [c1, y1, z], [c0, y1, z],
          [0, 0, 1],
          [u0, v0], [u1, v0], [u1, v1], [u0, v1]
        );
      } else if (side === 'south') {
        const z = maxZ - inset;
        pushTexturedQuad(
          positions, normals, uvs, indices,
          [c1, y0, z], [c0, y0, z], [c0, y1, z], [c1, y1, z],
          [0, 0, -1],
          [u0, v0], [u1, v0], [u1, v1], [u0, v1]
        );
      } else if (side === 'west') {
        const x = minX + inset;
        pushTexturedQuad(
          positions, normals, uvs, indices,
          [x, y0, c1], [x, y0, c0], [x, y1, c0], [x, y1, c1],
          [1, 0, 0],
          [u0, v0], [u1, v0], [u1, v1], [u0, v1]
        );
      } else {
        const x = maxX - inset;
        pushTexturedQuad(
          positions, normals, uvs, indices,
          [x, y0, c0], [x, y0, c1], [x, y1, c1], [x, y1, c0],
          [-1, 0, 0],
          [u0, v0], [u1, v0], [u1, v1], [u0, v1]
        );
      }
    };

    let cursor = cStart;
    for (const h of info.holes) {
      const h0 = Math.max(cStart, h.c0);
      const h1 = Math.min(cEnd, h.c1);
      if (h1 <= h0) continue;
      if (h0 > cursor) addRect(cursor, h0, floorY, wallH);
      if (h.y0 > floorY + 0.04) addRect(h0, h1, floorY, Math.min(wallH, h.y0));
      if (h.y1 < wallH - 0.04) addRect(h0, h1, Math.max(floorY, h.y1), wallH);
      cursor = Math.max(cursor, h1);
    }
    if (cursor < cEnd) addRect(cursor, cEnd, floorY, wallH);
  }

  if (positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

function buildFloorGeometry(room: HouseMeta['rooms'][number]): THREE.BufferGeometry {
  const [minX, minZ, maxX, maxZ] = room.bounds;
  const x0 = minX + 0.02;
  const x1 = maxX - 0.02;
  const z0 = minZ + 0.02;
  const z1 = maxZ - 0.02;
  const y = 0.045;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  pushTexturedQuad(
    positions, normals, uvs, indices,
    [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0],
    [0, 1, 0],
    [x0, z1], [x1, z1], [x1, z0], [x0, z0]
  );
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

function buildCeilingGeometry(house: HouseMeta, room: HouseMeta['rooms'][number]): THREE.BufferGeometry {
  const [minX, minZ, maxX, maxZ] = room.bounds;
  const x0 = minX + 0.04;
  const x1 = maxX - 0.04;
  const z0 = minZ + 0.04;
  const z1 = maxZ - 0.04;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  if (house.id === 9 && room.vaulted) {
    // Vaulted ceiling over House 9 Pièce de vie east of the kitchen beam (house9.json kitchenBeam; ridge along X = 0),
    // 2 cm under the roof underside from src/lib/house9Roof.ts (permit pitch + build-up)
    const mainRoof = house9MainRoof(house.dimensions);
    const ridgeH = mainRoof.ridgeUnderY - 0.02;
    const yAt = (x: number) => mainRoof.underY(x) - 0.02;
    const beam = house.dimensions?.kitchenBeam;
    const vx0 = Math.max(x0, beam ? beam.x + beam.width / 2 : -1.73);

    // West slope (vx0 -> 0) and East slope (0 -> x1)
    if (vx0 < 0 && x1 > 0) {
      const yL = yAt(vx0);
      const yR = yAt(x1);
      pushTexturedQuad(
        positions, normals, uvs, indices,
        [vx0, yL, z0], [0, ridgeH, z0], [0, ridgeH, z1], [vx0, yL, z1],
        [0.41, -0.91, 0],
        [vx0, z0], [0, z0], [0, z1], [vx0, z1]
      );
      pushTexturedQuad(
        positions, normals, uvs, indices,
        [0, ridgeH, z0], [x1, yR, z0], [x1, yR, z1], [0, ridgeH, z1],
        [-0.41, -0.91, 0],
        [0, z0], [x1, z0], [x1, z1], [0, z1]
      );
    } else {
      const yA = yAt(vx0);
      const yB = yAt(x1);
      pushTexturedQuad(
        positions, normals, uvs, indices,
        [vx0, yA, z0], [x1, yB, z0], [x1, yB, z1], [vx0, yA, z1],
        [0, -1, 0],
        [vx0, z0], [x1, z0], [x1, z1], [vx0, z1]
      );
    }
  } else {
    const y =
      house.id === 9 && room.id === 'atelier'
        ? (house.dimensions?.atelier?.eaveHeight ?? 2.75) - 0.02
        : (house.dimensions?.wallHeight ?? 2.8) - 0.02;
    pushTexturedQuad(
      positions, normals, uvs, indices,
      [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1],
      [0, -1, 0],
      [x0, z0], [x1, z0], [x1, z1], [x0, z1]
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

function FinishSurfaceMesh({
  geometry,
  finishId,
  opacity,
  polygonOffset = false,
}: {
  geometry: THREE.BufferGeometry;
  finishId: string;
  opacity: number;
  polygonOffset?: boolean;
}) {
  const pbr = useMemo(() => getFinishPbrMaps(finishId), [finishId]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  if (!pbr || opacity <= 0.01) return null;

  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial
        key={finishId}
        color="#ffffff"
        map={pbr.map}
        bumpMap={pbr.bumpMap ?? null}
        bumpScale={pbr.bumpScale ?? 0.015}
        roughnessMap={pbr.roughnessMap ?? null}
        roughness={pbr.roughness ?? 0.75}
        metalness={pbr.metalness ?? 0.02}
        transparent={opacity < 0.99}
        opacity={opacity}
        polygonOffset={polygonOffset}
        polygonOffsetFactor={polygonOffset ? -2 : 0}
        polygonOffsetUnits={polygonOffset ? -2 : 0}
      />
    </mesh>
  );
}

function RoomFinishesLayer({
  house,
  roomFinishes,
  effectiveRoof,
  cameraMode,
  houseOpacity,
  selectedFinishRoomId,
  finishStudioOpen,
}: {
  house: HouseMeta;
  roomFinishes: RoomFinishRecord[];
  effectiveRoof: boolean;
  cameraMode: CameraMode;
  houseOpacity: number;
  selectedFinishRoomId: string | null;
  finishStudioOpen: boolean;
}) {
  const finishesByRoom = useMemo(() => {
    const map = new Map<string, Partial<Record<RoomFinishRecord['surface'], string>>>();
    // Builder defaults from the house JSON (e.g. tiled shower-room walls); saved Finish Studio choices override them.
    for (const room of house.rooms) {
      if (room.defaultFinishes) map.set(room.id, { ...room.defaultFinishes });
    }
    for (const rec of roomFinishes) {
      let entry = map.get(rec.roomId);
      if (!entry) {
        entry = {};
        map.set(rec.roomId, entry);
      }
      entry[rec.surface] = rec.finishId;
    }
    return map;
  }, [roomFinishes, house.rooms]);

  const meshes = useMemo(() => {
    const list: Array<{
      key: string;
      geometry: THREE.BufferGeometry;
      finishId: string;
      polygonOffset?: boolean;
    }> = [];

    for (const room of house.rooms) {
      const rec = finishesByRoom.get(room.id);
      if (!rec) continue;

      if (rec.floor) {
        list.push({
          key: `${room.id}-floor-${rec.floor}`,
          geometry: buildFloorGeometry(room),
          finishId: rec.floor,
          polygonOffset: true,
        });
      }

      if (rec.walls || rec.accent_wall) {
        const accentSide = pickAccentWallSide(house, room);
        const allSides: CardinalSide[] = ['north', 'south', 'west', 'east'];
        if (rec.accent_wall) {
          const g = buildWallSidesGeometry(house, room, [accentSide]);
          if (g) {
            list.push({
              key: `${room.id}-accent-${rec.accent_wall}`,
              geometry: g,
              finishId: rec.accent_wall,
              polygonOffset: true,
            });
          }
        }
        if (rec.walls) {
          const wallSides = rec.accent_wall ? allSides.filter((s) => s !== accentSide) : allSides;
          const g = buildWallSidesGeometry(house, room, wallSides);
          if (g) {
            list.push({
              key: `${room.id}-walls-${rec.walls}`,
              geometry: g,
              finishId: rec.walls,
              polygonOffset: true,
            });
          }
        }
      }

      if (rec.ceiling && effectiveRoof && cameraMode !== 'plan2d') {
        list.push({
          key: `${room.id}-ceiling-${rec.ceiling}`,
          geometry: buildCeilingGeometry(house, room),
          finishId: rec.ceiling,
          polygonOffset: true,
        });
      }
    }

    return list;
  }, [house, finishesByRoom, effectiveRoof, cameraMode]);

  const highlightedRoom = useMemo(() => {
    if (!finishStudioOpen || !selectedFinishRoomId) return null;
    return house.rooms.find((r) => r.id === selectedFinishRoomId) ?? null;
  }, [finishStudioOpen, selectedFinishRoomId, house.rooms]);

  return (
    <group>
      {meshes.map((m) => (
        <FinishSurfaceMesh
          key={m.key}
          geometry={m.geometry}
          finishId={m.finishId}
          opacity={houseOpacity}
          polygonOffset={m.polygonOffset}
        />
      ))}

      {/* Active room selection outline while Finish Studio is open */}
      {highlightedRoom && (
        <Line
          points={[
            [highlightedRoom.bounds[0] + 0.08, 0.08, highlightedRoom.bounds[1] + 0.08],
            [highlightedRoom.bounds[2] - 0.08, 0.08, highlightedRoom.bounds[1] + 0.08],
            [highlightedRoom.bounds[2] - 0.08, 0.08, highlightedRoom.bounds[3] - 0.08],
            [highlightedRoom.bounds[0] + 0.08, 0.08, highlightedRoom.bounds[3] - 0.08],
            [highlightedRoom.bounds[0] + 0.08, 0.08, highlightedRoom.bounds[1] + 0.08],
          ]}
          color="#10b981"
          lineWidth={2.5}
        />
      )}
    </group>
  );
}

/** House-local hit point and surface normal of a pointer event on the house shell (for wall fixtures). */
function houseHitLocal(
  house: HouseMeta,
  baseY: number,
  e: ThreeEvent<MouseEvent> | ThreeEvent<PointerEvent>
): { point: { x: number; z: number }; normal: { x: number; y: number; z: number } } | null {
  if (!e.face) return null;
  const local = worldToHouseLocal(house, baseY, e.point.x, e.point.y, e.point.z);
  const n = e.face.normal.clone().transformDirection(e.object.matrixWorld);
  const rad = (house.placement.rotationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const sn = Math.sin(rad);
  return { point: { x: local.x, z: local.z }, normal: { x: n.x * c - n.z * sn, y: n.y, z: n.x * sn + n.z * c } };
}

function HouseModel({
  house,
  terrain,
  showRoof,
  houseOpacity,
  cameraMode,
  focus,
  showTechOverlay,
  planLabels = 'hover',
  isEditableHighlight,
  lightFactor,
  items,
  roomFinishes,
  selectedFinishRoomId,
  finishStudioOpen,
  selectedItemId,
  magneticSnap,
  placingCatalogItem,
  measureMode = false,
  onFloorClick,
  onSelectItem,
  onPreviewTransform,
  onCommitTransform,
  onDragActiveChange,
  onPlaceAtPoint,
  onMeasurePick,
  onMeasureHover,

  onSelectFinishRoom,
  onFocusHouse,
  interiorCulled = false,
  outdoorDetailHidden = false,
}: {
  house: HouseMeta;
  terrain: TerrainData;
  showRoof: boolean;
  houseOpacity: number;
  cameraMode: CameraMode;
  focus: FocusTarget;
  showTechOverlay: boolean;
  planLabels?: PlanLabelMode;
  isEditableHighlight: boolean;
  lightFactor: number;
  items: PlacedItem[];
  roomFinishes: RoomFinishRecord[];
  selectedFinishRoomId: string | null;
  finishStudioOpen: boolean;
  selectedItemId: number | null;
  magneticSnap: boolean;
  placingCatalogItem: CatalogItem | null;
  measureMode?: boolean;
  onFloorClick?: (pt: THREE.Vector3) => void;
  onSelectItem: (item: PlacedItem) => void;
  onPreviewTransform: (id: number, patch: Partial<PlacedItem>) => void;
  onCommitTransform: (item: PlacedItem, patch: Partial<PlacedItem>) => void;
  onDragActiveChange: (active: boolean) => void;
  onPlaceAtPoint?: (house: HouseMeta, localPt: { x: number; y: number; z: number }) => void;
  onMeasurePick?: (pt: THREE.Vector3) => void;
  onMeasureHover?: (pt: THREE.Vector3) => void;

  onSelectFinishRoom?: (roomId: string) => void;
  onFocusHouse?: (target: FocusTarget) => void;
  interiorCulled?: boolean;
  /** Walker is indoors in the other house: skip this house's lights and terrace furniture. */
  outdoorDetailHidden?: boolean;
}) {
  const [hoveredRoomId, setHoveredRoomId] = useState<string | null>(null);
  const url = `/protected/models/house${house.id}.glb${house.modelVersion ? `?v=${house.modelVersion}` : ''}`;
  const { scene } = useGLTF(url);
  const cloned = useMemo(() => {
    const root = scene.clone(true);
    const tex = getHouseTextureLibrary();

    const pbrForMesh = (meshName: string): PbrMaterialMaps | null => {
      switch (meshName) {
        case 'walls_ext':
          return house.id === 9 ? tex.woodCladding : tex.limeRenderWarm;
        case 'walls_atelier':
          return tex.limeRender;
        case 'colonnade':
          return tex.limeRenderWarm;
        case 'walls_int':
        case 'ceilings':
          return tex.interiorPlaster;
        case 'walls_osb':
          return tex.osbBoard;
        case 'wood_accent':
          return tex.woodSlats;
        case 'floors':
          return tex.oakFloor;
        case 'floors_tile':
          return tex.ceramicTile;
        case 'terrace':
          return house.id === 9 ? tex.woodDeck : tex.travertinePaving;
        case 'trusses':
        case 'carport_timber':
          return tex.timberBeam;
        case 'roof':
          return tex.terracottaTiles;
        case 'pool_basin':
          return tex.poolTile;
        case 'pool_water':
          return tex.poolWater;
        default:
          return null;
      }
    };

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const srcMat = obj.material as THREE.MeshStandardMaterial | undefined;
      const mat = srcMat ? srcMat.clone() : new THREE.MeshStandardMaterial();
      const pbr = pbrForMesh(obj.name);

      if (pbr) {
        // White base color so the procedural albedo map renders with true calibrated colors
        mat.color.set('#ffffff');
        mat.map = pbr.map;
        if (pbr.bumpMap) {
          mat.bumpMap = pbr.bumpMap;
          mat.bumpScale = pbr.bumpScale ?? 0.02;
        }
        if (pbr.roughnessMap) {
          mat.roughnessMap = pbr.roughnessMap;
        }
        if (pbr.roughness !== undefined) mat.roughness = pbr.roughness;
        if (pbr.metalness !== undefined) mat.metalness = pbr.metalness;
        if (pbr.transparent !== undefined) mat.transparent = pbr.transparent;
        if (pbr.opacity !== undefined) mat.opacity = pbr.opacity;
        if (pbr.side !== undefined) mat.side = pbr.side;
      }

      if (obj.name === 'glass' || obj.userData?.role === 'glass') {
        mat.transparent = true;
        mat.opacity = 0.28;
        mat.roughness = 0.08;
        mat.metalness = 0.18;
        mat.depthWrite = false;
      } else if (obj.name === 'pool_water') {
        mat.depthWrite = false;
      }

      mat.needsUpdate = true;
      obj.material = mat;
    });

    return root;
  }, [scene, house.id]);

  // Subtle sunlit ripple drift on House 11 swimming pool water (desktop only)
  useFrame((_, delta) => {
    if (house.id !== 11 || !getPerfProfile().animatePoolWater) return;
    const tex = getHouseTextureLibrary();
    tex.poolWater.map.offset.x = (tex.poolWater.map.offset.x + delta * 0.014) % 1;
    tex.poolWater.map.offset.y = (tex.poolWater.map.offset.y + delta * 0.009) % 1;
    if (tex.poolWater.bumpMap) {
      tex.poolWater.bumpMap.offset.copy(tex.poolWater.map.offset);
    }
  });

  // Openable window leaves baked in the GLB (window_leaf_* nodes, scripts/build-houses.mjs). Closed in the GLB.
  const windowLeaves = useMemo(() => {
    const list: {
      key: string;
      node: THREE.Object3D;
      turnNode: THREE.Object3D;
      motion: WindowLeafMotion;
      base: THREE.Vector3;
      cur: { tilt: number; turn: number; slide: number };
    }[] = [];
    cloned.traverse((obj) => {
      const motion = obj.userData?.windowLeaf as WindowLeafMotion | undefined;
      if (!motion || obj.children.length === 0) return;
      list.push({
        key: `${house.id}:${motion.id}`,
        node: obj,
        turnNode: obj.children[0],
        motion,
        base: obj.position.clone(),
        cur: { tilt: 0, turn: 0, slide: 0 },
      });
    });
    return list;
  }, [cloned, house.id]);

  useEffect(() => {
    const nodes = windowLeaves.map((l) => l.node);
    leafRegistry.set(house.id, nodes);
    return () => {
      if (leafRegistry.get(house.id) === nodes) leafRegistry.delete(house.id);
    };
  }, [house.id, windowLeaves]);

  useFrame((_, rawDelta) => {
    if (windowLeaves.length === 0) return;
    const k = Math.min(1, Math.min(rawDelta, 0.05) * 9);
    for (const leaf of windowLeaves) {
      const target = leafPose(leaf.motion, getLeafStep(leaf.key));
      const c = leaf.cur;
      if (
        Math.abs(target.tilt - c.tilt) < 1e-4 &&
        Math.abs(target.turn - c.turn) < 1e-4 &&
        Math.abs(target.slide - c.slide) < 1e-4
      ) {
        continue;
      }
      const snap = (from: number, to: number) => (Math.abs(to - from) < 0.002 ? to : from + (to - from) * k);
      // Leave the tilt before turning or sliding, and close the turn before tilting (like a real tilt-turn handle).
      const tiltTarget = c.turn !== 0 || c.slide !== 0 ? 0 : target.tilt;
      c.tilt = snap(c.tilt, tiltTarget);
      const moveOk = Math.abs(c.tilt) < 0.01;
      c.turn = snap(c.turn, moveOk ? target.turn : 0);
      c.slide = snap(c.slide, moveOk ? target.slide : 0);
      if (leaf.motion.wallAxis === 'x') {
        leaf.node.rotation.x = c.tilt;
        leaf.node.position.set(leaf.base.x + c.slide, leaf.base.y, leaf.base.z);
      } else {
        leaf.node.rotation.z = c.tilt;
        leaf.node.position.set(leaf.base.x, leaf.base.y, leaf.base.z + c.slide);
      }
      leaf.turnNode.rotation.y = c.turn;
    }
  });

  const baseY = useMemo(
    () => sampleTerrainY(terrain, house.placement.x, house.placement.z) + house.placement.yOffsetAboveTerrain,
    [terrain, house]
  );

  const effectiveRoof = cameraMode === 'plan2d' ? false : showRoof;

  useEffect(() => {
    const showHouse = houseOpacity > 0.01;
    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const isGlass = obj.name === 'glass' || obj.userData?.role === 'glass';
        const isTranslucent = isGlass || obj.name === 'pool_water';
        obj.castShadow = showHouse && houseOpacity > 0.15 && !isTranslucent;
        obj.receiveShadow = showHouse && !isGlass;

        if (obj.name === 'roof' || obj.name === 'ceilings' || obj.name === 'gutters' || obj.name === 'solar_cells' || obj.name === 'solar_frame') {
          obj.visible = showHouse && effectiveRoof;
        } else if (obj.name === 'trusses') {
          obj.visible = showHouse && cameraMode !== 'plan2d' && effectiveRoof;
        } else {
          obj.visible = showHouse;
        }

        const mat = obj.material as THREE.MeshStandardMaterial;
        if (mat && !isTranslucent) {
          mat.transparent = houseOpacity < 0.99;
          mat.opacity = houseOpacity;
          mat.needsUpdate = true;
        }
      }
    });
  }, [cloned, effectiveRoof, houseOpacity, cameraMode]);

  const { kitchenFinishByRoom, defaultKitchenFinishId } = useMemo(() => {
    const map = new Map<string, string>();
    let fallback: string | null = null;
    for (const rec of roomFinishes) {
      if (rec.surface === 'kitchen') {
        map.set(rec.roomId, rec.finishId);
        if (!fallback) fallback = rec.finishId;
      }
    }
    return { kitchenFinishByRoom: map, defaultKitchenFinishId: fallback };
  }, [roomFinishes]);

  const handleRoomPickClick = (pt: THREE.Vector3): boolean => {
    if (!isEditableHighlight || !finishStudioOpen || placingCatalogItem || !onSelectFinishRoom) {
      return false;
    }
    const localPt = worldToHouseLocal(house, baseY, pt.x, pt.y, pt.z);
    // Prefer specific interior rooms over large exterior terrace bounds
    const hit =
      house.rooms.find(
        (r) =>
          !isExteriorRoom(r.id) &&
          localPt.x >= r.bounds[0] &&
          localPt.x <= r.bounds[2] &&
          localPt.z >= r.bounds[1] &&
          localPt.z <= r.bounds[3]
      ) ??
      house.rooms.find(
        (r) =>
          localPt.x >= r.bounds[0] &&
          localPt.x <= r.bounds[2] &&
          localPt.z >= r.bounds[1] &&
          localPt.z <= r.bounds[3]
      );
    if (hit) {
      onSelectFinishRoom(hit.id);
      return true;
    }
    return false;
  };

  // Unload interior furniture, finishes & indoor lights whenever the interior is out of sight:
  // - In Orbit mode with opaque roofs closed
  // - In Walk mode when the walker is in/near the OTHER house or >22m away in the garden
  const effectiveInteriorCulled =
    !isEditableHighlight &&
    (interiorCulled || (cameraMode === 'orbit' && effectiveRoof && houseOpacity >= 0.99));

  const visibleItems = useMemo(() => {
    if (!effectiveInteriorCulled) {
      return items;
    }
    const interiorRooms = house.rooms.filter((r) => !isExteriorRoom(r.id));
    return items.filter((it) => {
      // Keep items that are outside all interior room footprints (e.g. terrace tables, sun loungers)
      for (const r of interiorRooms) {
        if (it.x >= r.bounds[0] && it.x <= r.bounds[2] && it.z >= r.bounds[1] && it.z <= r.bounds[3]) {
          return false;
        }
      }
      return true;
    });
  }, [items, effectiveInteriorCulled, house.rooms]);

  const houseTarget: FocusTarget = house.id === 9 ? 'house9' : 'house11';
  const canClickToFocusHouse =
    cameraMode === 'orbit' &&
    Boolean(onFocusHouse) &&
    !measureMode &&
    !(isEditableHighlight && (placingCatalogItem || finishStudioOpen)) &&
    (!isEditableHighlight || focus !== houseTarget);

  const [hoveredHouse, setHoveredHouse] = useState(false);
  const hoverClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!canClickToFocusHouse && hoveredHouse) {
      setHoveredHouse(false);
    }
  }, [canClickToFocusHouse, hoveredHouse]);

  useEffect(() => {
    if (!hoveredHouse || !canClickToFocusHouse) return;
    const prev = document.body.style.cursor;
    document.body.style.cursor = 'pointer';
    return () => {
      document.body.style.cursor = prev;
    };
  }, [hoveredHouse, canClickToFocusHouse]);

  useEffect(() => {
    return () => {
      if (hoverClearTimerRef.current !== null) {
        window.clearTimeout(hoverClearTimerRef.current);
      }
    };
  }, []);

  const handleHousePointerOver = (e: ThreeEvent<PointerEvent>) => {
    if (!canClickToFocusHouse) return;
    e.stopPropagation();
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    setHoveredHouse(true);
  };

  const handleHousePointerOut = () => {
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
    }
    hoverClearTimerRef.current = window.setTimeout(() => {
      hoverClearTimerRef.current = null;
      setHoveredHouse(false);
    }, 35);
  };

  return (
    <group
      position={[house.placement.x, baseY, house.placement.z]}
      rotation={[0, (house.placement.rotationDeg * Math.PI) / 180, 0]}
    >
      <primitive
        object={cloned}
        onPointerOver={handleHousePointerOver}
        onPointerOut={handleHousePointerOut}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          // Edit sockets & taps: a tap on a wall moves the selected fixture there or adds a new one.
          if (isEditableHighlight && e.face && e.delta <= 8) {
            const hit = houseHitLocal(house, baseY, e);
            if (hit && fixtureWallClick(house, hit.point, hit.normal)) {
              e.stopPropagation();
              return;
            }
          }
          if (measureMode && onMeasurePick) {
            e.stopPropagation();
            onMeasurePick(e.point.clone());
            return;
          }
          if (isEditableHighlight && placingCatalogItem && onPlaceAtPoint) {
            e.stopPropagation();
            const localPt = worldToHouseLocal(house, baseY, e.point.x, e.point.y, e.point.z);
            onPlaceAtPoint(house, localPt);
            return;
          }
          if (handleRoomPickClick(e.point)) {
            e.stopPropagation();
            return;
          }
          if (canClickToFocusHouse && e.delta <= 8 && e.button === 0) {
            e.stopPropagation();
            onFocusHouse?.(houseTarget);
            return;
          }
          // Click a window leaf: closed → (tilt) → open → closed, as the plan allows.
          const leafNode = e.button === 0 && e.delta <= 8 ? findLeafNode(e.object) : null;
          if (leafNode) {
            e.stopPropagation();
            cycleLeaf(`${house.id}:${(leafNode.userData.windowLeaf as WindowLeafMotion).id}`, leafNode.userData.windowLeaf);
            return;
          }
          if (!onFloorClick || e.delta > 5 || e.button !== 0) return;
          e.stopPropagation();
          onFloorClick(e.point.clone());
        }}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => {
          if (isEditableHighlight && e.face && getFixtureState().dragging) {
            const hit = houseHitLocal(house, baseY, e);
            if (hit) fixtureDragOver(house, hit.point, hit.normal);
            return;
          }
          if (measureMode && onMeasureHover) {
            e.stopPropagation();
            onMeasureHover(e.point.clone());
          }
        }}
      />

      {/* Live per-room interior finishes (unmounted when interior is culled to save draw calls) */}
      {!effectiveInteriorCulled && (
        <RoomFinishesLayer
          house={house}
          roomFinishes={roomFinishes}
          effectiveRoof={effectiveRoof}
          cameraMode={cameraMode}
          houseOpacity={houseOpacity}
          selectedFinishRoomId={isEditableHighlight ? selectedFinishRoomId : null}
          finishStudioOpen={isEditableHighlight && finishStudioOpen}
        />
      )}

      <OutdoorOnly hidden={outdoorDetailHidden}>
      {/* Warm evening/night architectural interior lights */}
      <HouseInteriorLights
        house={house}
        lightFactor={lightFactor}
        placedItems={visibleItems}
        exteriorOnly={effectiveInteriorCulled}
      />

      {/* Placed furniture items (visible in both View and Design modes; editable only in own house) */}
      <HouseFurnitureLayer
        house={house}
        baseY={baseY}
        items={visibleItems}
        selectedItemId={selectedItemId}
        canEdit={isEditableHighlight}
        magneticSnap={magneticSnap}
        measureMode={measureMode}

        kitchenFinishByRoom={kitchenFinishByRoom}
        defaultKitchenFinishId={defaultKitchenFinishId}
        onSelectItem={onSelectItem}
        onPreviewTransform={onPreviewTransform}
        onCommitTransform={onCommitTransform}
        onDragActiveChange={onDragActiveChange}
        onMeasurePick={onMeasurePick}
        onMeasureHover={onMeasureHover}
      />
      </OutdoorOnly>

      {/* Technical PDF Overlay in 2D Plan Mode */}
      {cameraMode === 'plan2d' && showTechOverlay && (
        <Suspense fallback={null}>
          <TechnicalOverlay house={house} baseY={0} />
        </Suspense>
      )}

      {/* Room hover plates (invisible): show a room's label only while the pointer is over it */}
      {cameraMode === 'plan2d' &&
        planLabels === 'hover' &&
        house.rooms.map((r) => (
          <mesh
            key={`hover-${r.id}`}
            position={[(r.bounds[0] + r.bounds[2]) / 2, 0.06, (r.bounds[1] + r.bounds[3]) / 2]}
            rotation={[-Math.PI / 2, 0, 0]}
            onPointerOver={() => setHoveredRoomId(r.id)}
            onPointerOut={() => setHoveredRoomId((cur) => (cur === r.id ? null : cur))}
          >
            <planeGeometry args={[Math.abs(r.bounds[2] - r.bounds[0]), Math.abs(r.bounds[3] - r.bounds[1])]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
          </mesh>
        ))}

      {/* Room labels in 2D Plan Mode (always, on hover, or off) */}
      {cameraMode === 'plan2d' &&
        planLabels !== 'off' &&
        house.rooms
          .filter((r) => planLabels === 'all' || r.id === hoveredRoomId)
          .map((r) => {
          let cx = (r.bounds[0] + r.bounds[2]) / 2;
          let cz = (r.bounds[1] + r.bounds[3]) / 2;
          if (house.id === 11 && r.id === 'terrasse') {
            cx = 1.5;
            cz = 6.2;
          } else if (house.id === 11 && r.id === 'local-tech') {
            cz = -5.65;
          } else if (house.id === 11 && r.id === 'buanderie') {
            cz = -2.85;
          }
          return (
            <Html key={r.id} position={[cx, 3.1, cz]} center distanceFactor={34} zIndexRange={[10, 0]}>
              <div className="pointer-events-none px-1 py-0.5 rounded bg-white/90 border border-stone-300/80 shadow-2xs text-center leading-none whitespace-nowrap">
                <div className="text-[9px] font-semibold text-stone-800">{r.name}</div>
                <div className="text-[8px] text-stone-500 mt-0.5">{r.areaM2} m²</div>
              </div>
            </Html>
          );
        })}

      {/* Floating House badge in Orbit mode (fixed crisp screen-space size so it never blows up or overlaps mobile top controls when close) */}
      {cameraMode === 'orbit' && (
        <Html position={[0, 6.4, 0]} center zIndexRange={[10, 0]}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFocusHouse?.(houseTarget);
            }}
            title={`Click anywhere on House ${house.id} to fly to its front door`}
            className={`px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-semibold shadow-md whitespace-nowrap border cursor-pointer hover:scale-105 transition ${
              hoveredHouse && canClickToFocusHouse ? 'scale-105 ring-2 ring-white/80 brightness-110 ' : ''
            }${
              isEditableHighlight
                ? 'bg-emerald-600 text-white border-emerald-200 ring-2 ring-emerald-400/60'
                : house.id === 9
                  ? 'bg-emerald-900/90 hover:bg-emerald-800 text-emerald-50 border-emerald-400/50'
                  : 'bg-amber-900/90 hover:bg-amber-800 text-amber-50 border-amber-400/50'
            }`}
          >
            House {house.id} · {house.id === 9 ? 'Menno & Joscelyne' : 'Tim & Chloe'}
            {isEditableHighlight && (
              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-white/25 text-[10px]">Design</span>
            )}
          </button>
        </Html>
      )}
    </group>
  );
}

function DynamicSunLight({
  sun,
  lat,
  lon,
  cameraMode,
  focus,
  houses,
  shadowVersion,
}: {
  sun: SunState;
  lat: number;
  lon: number;
  cameraMode: CameraMode;
  focus: FocusTarget;
  houses: HouseMeta[];
  shadowVersion: string;
}) {
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const targetObj = useMemo(() => new THREE.Object3D(), []);
  const { camera, gl } = useThree();
  const perf = getPerfProfile();
  const sunInfo = useMemo(() => computeSunVector(sun, lat, lon), [sun, lat, lon]);
  const lastShadowKeyRef = useRef<string>('');

  const intensity = sunInfo.isDay
    ? Math.max(0.25, Math.min(1.85, Math.sin((sunInfo.altitudeDeg * Math.PI) / 180) * 2.4))
    : 0.06;
  const sunColor = sunInfo.altitudeDeg < 8 ? '#ffb46e' : sunInfo.altitudeDeg < 16 ? '#ffd7a3' : '#fffdf5';
  const showSkyDome = sunInfo.altitudeDeg > -5;

  // Disable automatic per-frame shadow re-rendering; we trigger gl.shadowMap.needsUpdate
  // only when the sun, scene geometry, or quantized Walk shadow center actually changes.
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    // Catch async GLB / texture / Suspense mounts shortly after initial load
    const t1 = window.setTimeout(() => {
      gl.shadowMap.needsUpdate = true;
    }, 350);
    const t2 = window.setTimeout(() => {
      gl.shadowMap.needsUpdate = true;
    }, 1200);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl]);

  useEffect(() => {
    lastShadowKeyRef.current = '';
    gl.shadowMap.needsUpdate = true;
  }, [gl, shadowVersion, sunInfo.position[0], sunInfo.position[1], sunInfo.position[2], cameraMode, focus]);

  // Adaptive shadow frustum: tight 48m in Walk (quantized to 4m grid), sharp 190m on House #9/#11, wide 560m across the hamlet
  useFrame(() => {
    const light = lightRef.current;
    if (!light) return;
    const isWalk = cameraMode === 'walk';
    const focusedHouse =
      !isWalk && focus !== 'site'
        ? houses.find((h) => h.id === (focus === 'house9' ? 9 : 11))
        : undefined;

    const cx = isWalk
      ? Math.round(camera.position.x / 4) * 4
      : focusedHouse
        ? focusedHouse.placement.x
        : -6;
    const cy = isWalk ? Math.round((camera.position.y - 1.5) / 2) * 2 : -2;
    const cz = isWalk
      ? Math.round(camera.position.z / 4) * 4
      : focusedHouse
        ? focusedHouse.placement.z
        : -30;
    const half = isWalk ? 24 : focusedHouse ? 95 : 280;
    const distScale = isWalk ? 1.0 : focusedHouse ? 1.8 : 3.6;

    const key = `${cx}|${cy}|${cz}|${half}|${sunInfo.position[0].toFixed(2)}|${sunInfo.position[1].toFixed(2)}|${sunInfo.position[2].toFixed(2)}`;
    if (key === lastShadowKeyRef.current) return;
    lastShadowKeyRef.current = key;

    targetObj.position.set(cx, cy, cz);
    targetObj.updateMatrixWorld();
    light.position.set(
      cx + sunInfo.position[0] * distScale,
      cy + sunInfo.position[1] * distScale,
      cz + sunInfo.position[2] * distScale
    );

    const sc = light.shadow.camera;
    if (sc.left !== -half) {
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.updateProjectionMatrix();
    }
    gl.shadowMap.needsUpdate = true;
  });

  return (
    <>
      <primitive object={targetObj} />
      {showSkyDome && (
        <Sky
          distance={4500}
          sunPosition={sunInfo.position}
          turbidity={sunInfo.altitudeDeg < 14 ? 9 : 4}
          rayleigh={sunInfo.altitudeDeg < 8 ? 2.4 : 1.2}
        />
      )}
      {/* Soft image-based light carries most of the fill now; ambient + hemisphere are trimmed so
          surfaces facing different ways get different light (no flat "2005" walls). */}
      <SceneEnvironment sunAltitudeDeg={sunInfo.altitudeDeg} />
      <ambientLight intensity={sunInfo.isDay ? 0.1 : 0.08} color={sunInfo.isDay ? '#ffffff' : '#94a3b8'} />
      <hemisphereLight
        args={[
          sunInfo.isDay ? '#e0f2fe' : '#1e293b',
          sunInfo.isDay ? '#78716c' : '#292524',
          sunInfo.isDay ? 0.3 : 0.14,
        ]}
      />
      <directionalLight
        ref={lightRef}
        target={targetObj}
        color={sunColor}
        intensity={intensity}
        castShadow
        shadow-mapSize-width={perf.shadowMapSize}
        shadow-mapSize-height={perf.shadowMapSize}
        shadow-camera-near={10}
        shadow-camera-far={1050}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-radius={perf.isLowEnd ? 1.5 : 2.5}
      />
    </>
  );
}

function WalkDestinationRing({ target }: { target: THREE.Vector3 | null }) {
  const ringRef = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ringRef.current || !target) return;
    const s = 1 + Math.sin(clock.getElapsedTime() * 5) * 0.12;
    ringRef.current.scale.set(s, s, 1);
  });
  if (!target) return null;
  return (
    <mesh ref={ringRef} position={[target.x, target.y + 0.05, target.z]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.18, 0.28, 24]} />
      <meshBasicMaterial color="#10b981" transparent opacity={0.85} side={THREE.DoubleSide} />
    </mesh>
  );
}

/**
 * Animated interactive hinged doors for House 9 & House 11.
 * Doors swing smoothly 0° <-> 86° at 60fps when toggled via Enter, Numpad 0, HUD prompt, or direct click.
 */
function InteractiveDoorLeaf({
  door,
  isOpen,
  isFrontRed,
  leafColor,
  woodPbr = null,
  isHighlighted = false,
  onToggle,
}: {
  door: Doorway2D;
  isOpen: boolean;
  isFrontRed: boolean;
  /** Paint colour for a half-glazed leaf; undefined = white. House 9 front + garage side door = RAL 5015 (Menno 16/12). */
  leafColor?: string;
  /** Wood veneer maps for the leaf (House 9 interior doors are solid wood, Menno 16/12); null = painted white. */
  woodPbr?: PbrMaterialMaps | null;
  isHighlighted?: boolean;
  onToggle: (id: string) => void;
}) {
  const pivotRef = useRef<THREE.Group | null>(null);
  const isSliding = door.doorType === 'sliding';
  const hingeEnd: -1 | 1 = door.hingeEnd ?? -1;
  const swingSide: -1 | 1 = door.swingSide ?? (door.axis === 'x' ? -1 : 1);
  const slideDir: -1 | 1 = door.slideDir ?? -1;

  const leafW = Math.max(0.55, door.width - 0.08);
  const isHalfGlazed = door.doorType === 'half-glazed';
  // Exterior doors fill the opening up to the frame head (opening top − 5.5 cm head − 0.5 cm gap); the old fixed
  // 2.02 m left a 7.5 cm strip of sky above House 9's 2.15 m front door (Menno 16/12). Interior doors keep 2.02/2.06.
  const leafH =
    door.kind === 'exterior' && door.height && door.height > 2.1
      ? door.height - 0.06
      : isHalfGlazed
        ? 2.06
        : 2.02;
  const leafT = isSliding ? 0.036 : isHalfGlazed ? 0.052 : 0.042;

  // Exact hinge position & base orientation for hinged doors (or center for sliding pocket doors)
  const hingeX = isSliding
    ? door.x
    : door.axis === 'x'
      ? door.x + hingeEnd * (leafW / 2)
      : door.x;
  const hingeZ = isSliding
    ? door.z
    : door.axis === 'x'
      ? door.z
      : door.z + hingeEnd * (leafW / 2);

  const baseRotY = isSliding
    ? door.axis === 'x'
      ? 0
      : -Math.PI / 2
    : door.axis === 'x'
      ? hingeEnd === -1
        ? 0
        : Math.PI
      : hingeEnd === -1
        ? -Math.PI / 2
        : Math.PI / 2;

  // Exact right-hand-rule swing angle so every door opens strictly into its plan-verified swingSide
  const openAngle =
    (door.axis === 'x' ? hingeEnd * swingSide : -hingeEnd * swingSide) * Math.PI * 0.48;
  const openSlide = slideDir * leafW * 0.92;

  const currentVal = useRef(isOpen ? (isSliding ? openSlide : openAngle) : 0);

  useFrame((_, rawDelta) => {
    const target = isOpen ? (isSliding ? openSlide : openAngle) : 0;
    const diff = target - currentVal.current;
    if (Math.abs(diff) < 0.002) {
      if (currentVal.current !== target) {
        currentVal.current = target;
        if (pivotRef.current) {
          if (isSliding) {
            pivotRef.current.position.set(
              door.axis === 'x' ? door.x + target : door.x,
              0.045,
              door.axis === 'z' ? door.z + target : door.z
            );
          } else {
            pivotRef.current.rotation.y = baseRotY + target;
          }
        }
      }
      return;
    }
    const dt = Math.min(rawDelta, 0.05);
    currentVal.current += diff * Math.min(1, dt * 10);
    if (pivotRef.current) {
      if (isSliding) {
        pivotRef.current.position.set(
          door.axis === 'x' ? door.x + currentVal.current : door.x,
          0.045,
          door.axis === 'z' ? door.z + currentVal.current : door.z
        );
      } else {
        pivotRef.current.rotation.y = baseRotY + currentVal.current;
      }
    }
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onToggle(door.id);
  };

  // For sliding doors, leaf is centered at local x=0; for hinged doors, leaf extends +X from hinge
  const leafCenterX = isSliding ? 0 : leafW / 2;
  const handleX = isSliding ? -slideDir * (leafW / 2 - 0.11) : leafW - 0.11;

  return (
    <group
      ref={pivotRef}
      position={[
        isSliding && door.axis === 'x' ? door.x + currentVal.current : hingeX,
        0.045,
        isSliding && door.axis === 'z' ? door.z + currentVal.current : hingeZ,
      ]}
      rotation={[0, isSliding ? baseRotY : baseRotY + currentVal.current, 0]}
    >
      {/* Door leaf: 50% solid / 50% glazed service door (PS-oculus) OR standard solid door */}
      {isHalfGlazed ? (
        (() => {
          const midY = leafH * 0.5;
          const stileW = 0.085;
          const topRailH = 0.085;
          const glassW = Math.max(0.2, leafW - stileW * 2);
          const glassH = Math.max(0.2, leafH - midY - topRailH);
          const glassY = midY + glassH / 2;
          const emissive = '#000000';
          const emissiveInt = 0;
          const paint = leafColor ?? '#f0ece4';
          const bead = leafColor ?? '#d9d4ca';
          return (
            <group position={[leafCenterX, 0, 0]} onClick={handleClick}>
              <MergeStatic>
                {/* Solid lower 50% panel */}
                <mesh position={[0, midY / 2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[leafW, midY, leafT]} />
                  <meshStandardMaterial color={paint} roughness={0.72} metalness={0.04} emissive={emissive} emissiveIntensity={emissiveInt} />
                </mesh>
                {/* Upper 50% top rail & left/right stiles */}
                <mesh position={[0, leafH - topRailH / 2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[leafW, topRailH, leafT]} />
                  <meshStandardMaterial color={paint} roughness={0.72} metalness={0.04} emissive={emissive} emissiveIntensity={emissiveInt} />
                </mesh>
                <mesh position={[-leafW / 2 + stileW / 2, glassY, 0]} castShadow receiveShadow>
                  <boxGeometry args={[stileW, glassH, leafT]} />
                  <meshStandardMaterial color={paint} roughness={0.72} metalness={0.04} emissive={emissive} emissiveIntensity={emissiveInt} />
                </mesh>
                <mesh position={[leafW / 2 - stileW / 2, glassY, 0]} castShadow receiveShadow>
                  <boxGeometry args={[stileW, glassH, leafT]} />
                  <meshStandardMaterial color={paint} roughness={0.72} metalness={0.04} emissive={emissive} emissiveIntensity={emissiveInt} />
                </mesh>
                {/* Glazing bead framing the glass, same paint as the leaf */}
                <mesh position={[0, midY + 0.015, 0]}>
                  <boxGeometry args={[glassW + 0.03, 0.03, leafT + 0.014]} />
                  <meshStandardMaterial color={bead} roughness={0.42} metalness={0.35} />
                </mesh>
                <mesh position={[0, leafH - topRailH - 0.015, 0]}>
                  <boxGeometry args={[glassW + 0.03, 0.03, leafT + 0.014]} />
                  <meshStandardMaterial color={bead} roughness={0.42} metalness={0.35} />
                </mesh>
                <mesh position={[-glassW / 2 + 0.015, glassY, 0]}>
                  <boxGeometry args={[0.03, glassH, leafT + 0.014]} />
                  <meshStandardMaterial color={bead} roughness={0.42} metalness={0.35} />
                </mesh>
                <mesh position={[glassW / 2 - 0.015, glassY, 0]}>
                  <boxGeometry args={[0.03, glassH, leafT + 0.014]} />
                  <meshStandardMaterial color={bead} roughness={0.42} metalness={0.35} />
                </mesh>
                {/* Semi-transparent upper glass pane */}
                <mesh position={[0, glassY, 0]}>
                  <boxGeometry args={[glassW - 0.02, glassH - 0.02, 0.016]} />
                  <meshStandardMaterial color="#9ec5d6" roughness={0.08} metalness={0.15} transparent opacity={0.32} />
                </mesh>
              </MergeStatic>
            </group>
          );
        })()
      ) : (
        <mesh
          position={[leafCenterX, leafH / 2, 0]}
          castShadow
          receiveShadow
          onClick={handleClick}
        >
          <boxGeometry args={[leafW, leafH, leafT]} />
          {woodPbr ? (
            <meshStandardMaterial
              color="#ffffff"
              map={woodPbr.map}
              bumpMap={woodPbr.bumpMap ?? null}
              bumpScale={woodPbr.bumpScale ?? 0.01}
              roughness={woodPbr.roughness ?? 0.55}
              metalness={0.03}
            />
          ) : (
            <meshStandardMaterial
              color={isFrontRed ? '#8f2622' : '#f0ece4'}
              roughness={isFrontRed ? 0.55 : 0.72}
              metalness={0.04}
              emissive={'#000000'}
              emissiveIntensity={0}
            />
          )}
        </mesh>
      )}
      {/* Recessed flush pull handle for sliding pocket doors, or brushed metal lever for hinged doors */}
      <mesh position={[handleX, 1.0, 0]} onClick={handleClick}>
        <boxGeometry args={isSliding ? [0.036, 0.14, leafT + 0.012] : [0.11, 0.026, leafT + 0.06]} />
        <meshStandardMaterial
          color={'#3c4146'}
          roughness={0.35}
          metalness={0.65}
          emissive={'#000000'}
          emissiveIntensity={0}
        />
      </mesh>
    </group>
  );
}

/**
 * Custom 2.80×2.15 m wood double garage doors (Porte G Bois sur mesure):
 * Two equal outward-swinging leaves (~1.345 m × 2.065 m each) with 50% solid timber lower half,
 * 50% 2×2 glazed upper half with timber muntins, timber meeting stile and black iron handles. All wood, no
 * blue (Menno 16/12): the frame in the house model is timber too.
 * Swings outward (+Z onto driveway) to ~105° so the user feels the true swing footprint.
 */
function InteractiveDoubleGarageDoor({
  door,
  isOpen,
  isHighlighted = false,
  onToggle,
}: {
  door: Doorway2D;
  isOpen: boolean;
  isHighlighted?: boolean;
  onToggle: (id: string) => void;
}) {
  const leftPivotRef = useRef<THREE.Group | null>(null);
  const rightPivotRef = useRef<THREE.Group | null>(null);

  const innerW = Math.max(2.0, door.width - 0.11); // 2.69 m inside 0.055 m outer perimeter frame
  const leafW = innerW / 2; // 1.345 m per leaf
  const leafH = 2.065; // y = 0.03 .. 2.095
  const leafT = 0.07;
  const baseH = 1.03; // exact 50% solid wood lower half (y = 0.03 .. 1.06)
  const upperH = leafH - baseH; // 1.035 m glazed upper half
  const muntinT = 0.055;
  const cols = 2;
  const rows = 2;
  const cellW = (leafW - muntinT * (cols + 1)) / cols;
  const cellH = (upperH - muntinT * (rows + 1)) / rows;

  const swingSign = door.swingSide ?? 1;
  const openRad = (105 * Math.PI) / 180;
  const currentProgress = useRef(isOpen ? 1 : 0);

  useFrame((_, rawDelta) => {
    const target = isOpen ? 1 : 0;
    const diff = target - currentProgress.current;
    if (Math.abs(diff) < 0.002) {
      if (currentProgress.current !== target) {
        currentProgress.current = target;
        const angle = target * openRad * swingSign;
        if (leftPivotRef.current) leftPivotRef.current.rotation.y = -angle;
        if (rightPivotRef.current) rightPivotRef.current.rotation.y = angle;
      }
      return;
    }
    const dt = Math.min(rawDelta, 0.05);
    currentProgress.current += diff * Math.min(1, dt * 7);
    const angle = currentProgress.current * openRad * swingSign;
    if (leftPivotRef.current) leftPivotRef.current.rotation.y = -angle;
    if (rightPivotRef.current) rightPivotRef.current.rotation.y = angle;
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onToggle(door.id);
  };

  const renderLeaf = (side: 1 | -1) => {
    // side = +1 for left leaf (extends +X from left jamb), side = -1 for right leaf (extends -X from right jamb)
    const leafCenterX = side * (leafW / 2);
    const meetingX = side * (leafW - 0.006);
    const handleX = side * (leafW - 0.11);

    return (
      <group position={[0, 0, -leafT / 2]} onClick={handleClick}>
        <MergeStatic>
          {/* Lower 50% solid timber panel */}
          <mesh position={[leafCenterX, baseH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[leafW, baseH, leafT]} />
            <meshStandardMaterial
              color="#b58d63"
              roughness={0.72}
              metalness={0.04}
              emissive={'#000000'}
              emissiveIntensity={0}
            />
          </mesh>

          {/* Upper 50% vertical timber stiles (3 stiles for 2 columns) */}
          {[0, 1, 2].map((c) => {
            const sx = side * (muntinT / 2 + c * (cellW + muntinT));
            return (
              <mesh key={`st-${c}`} position={[sx, baseH + upperH / 2, 0]} castShadow receiveShadow>
                <boxGeometry args={[muntinT, upperH, leafT]} />
                <meshStandardMaterial
                  color="#b58d63"
                  roughness={0.72}
                  metalness={0.04}
                  emissive={'#000000'}
                  emissiveIntensity={0}
                />
              </mesh>
            );
          })}

          {/* Upper 50% horizontal timber rails (3 rails for 2 rows) */}
          {[0, 1, 2].map((r) => {
            const ry = baseH + muntinT / 2 + r * (cellH + muntinT);
            return (
              <mesh key={`rl-${r}`} position={[leafCenterX, ry, 0]} castShadow receiveShadow>
                <boxGeometry args={[leafW, muntinT, leafT]} />
                <meshStandardMaterial
                  color="#b58d63"
                  roughness={0.72}
                  metalness={0.04}
                  emissive={'#000000'}
                  emissiveIntensity={0}
                />
              </mesh>
            );
          })}

          {/* 4 glazed panes (2 rows × 2 cols) */}
          {[0, 1].map((r) =>
            [0, 1].map((c) => {
              const px = side * (muntinT + cellW / 2 + c * (cellW + muntinT));
              const py = baseH + muntinT + cellH / 2 + r * (cellH + muntinT);
              return (
                <mesh key={`gl-${r}-${c}`} position={[px, py, 0]}>
                  <boxGeometry args={[cellW + 0.004, cellH + 0.004, 0.02]} />
                  <meshStandardMaterial
                    color="#9ec5d6"
                    roughness={0.08}
                    metalness={0.15}
                    transparent
                    opacity={0.3}
                  />
                </mesh>
              );
            })
          )}

          {/* Timber meeting stile along the centre seam (all-wood doors, Menno 16/12: no blue) */}
          <mesh position={[meetingX, leafH / 2, 0]} castShadow>
            <boxGeometry args={[0.012, leafH, leafT + 0.008]} />
            <meshStandardMaterial color="#8f6b47" roughness={0.7} metalness={0.03} />
          </mesh>

          {/* Black iron pull handles on both exterior (+Z) and interior (-Z) faces */}
          <mesh position={[handleX, 1.02, 0]} castShadow>
            <boxGeometry args={[0.032, 0.22, leafT + 0.09]} />
            <meshStandardMaterial
              color="#24272c"
              roughness={0.38}
              metalness={0.45}
              emissive={'#000000'}
              emissiveIntensity={0}
            />
          </mesh>

        </MergeStatic>
      </group>
    );
  };

  const initAngle = currentProgress.current * openRad * swingSign;
  const leftHingeX = door.x - innerW / 2;
  const rightHingeX = door.x + innerW / 2;
  // Mount hinges on the exterior wall plane (+0.16 m from wall center) so outward-swinging leaves clear the facade
  const hingeZ = door.z + 0.16 * swingSign;

  return (
    <group>
      <group
        ref={leftPivotRef}
        position={[leftHingeX, 0.03, hingeZ]}
        rotation={[0, -initAngle, 0]}
      >
        {renderLeaf(1)}
      </group>
      <group
        ref={rightPivotRef}
        position={[rightHingeX, 0.03, hingeZ]}
        rotation={[0, initAngle, 0]}
      >
        {renderLeaf(-1)}
      </group>
    </group>
  );
}

/**
 * ZILTEN ACIER TIERCE Bicolore entrance leaf (CONTRAT.pdf 9.1.3.1, Plan RDC A3_12, Insertion paysagère A_18):
 * 1.00 m hinged center door flanked by two fixed 0.40 m glazed sidelights in the GLB.
 * - Exterior face: RAL 3004 Bordeaux Red (#7b1c24) satin powder-coated steel
 * - Interior face: Crisp white (#f2f0eb)
 * - True cutout centered vertical glass vision panel (0.24 m × 1.38 m) with slim brushed bezel
 * - Brushed stainless lever handles + vertical lock escutcheons on both sides + 3 reinforced hinges (paumelles)
 * - Swings smoothly inward into the Hall (0° <-> 86°) on click or walkthrough interaction.
 */
function InteractiveFrontTierceDoor({
  door,
  isOpen,
  isHighlighted = false,
  onToggle,
}: {
  door: Doorway2D;
  isOpen: boolean;
  isHighlighted?: boolean;
  onToggle: (id: string) => void;
}) {
  const pivotRef = useRef<THREE.Group | null>(null);
  const hingeEnd: -1 | 1 = door.hingeEnd ?? -1;
  const swingSide: -1 | 1 = door.swingSide ?? (door.axis === 'x' ? -1 : 1);

  const leafW = Math.max(0.75, door.width - 0.065); // 0.935 m inside 0.94 m clear mullion opening
  const leafH = 2.04; // y = 0.046 .. 2.086 (clears 0.044 alu threshold & 2.09 lintel)
  const leafT = 0.064;
  const halfT = leafT / 2;

  // Central vertical glazed vision panel cutout (0.24 m × 1.38 m)
  const visionW = 0.24;
  const visionH = 1.38;
  const visionBottom = 0.35; // world y ≈ 0.40 .. 1.78, matching Insertion paysagère A_18
  const visionTop = visionBottom + visionH;
  const sideStileW = (leafW - visionW) / 2;
  const topRailH = leafH - visionTop;
  const visionCenterX = leafW / 2;
  const visionCenterY = visionBottom + visionH / 2;
  const bezelT = 0.015;

  const hingeX = door.axis === 'x' ? door.x + hingeEnd * (leafW / 2) : door.x;
  const hingeZ = door.axis === 'x' ? door.z : door.z + hingeEnd * (leafW / 2);
  const baseRotY =
    door.axis === 'x'
      ? hingeEnd === -1
        ? 0
        : Math.PI
      : hingeEnd === -1
        ? -Math.PI / 2
        : Math.PI / 2;
  const openAngle =
    (door.axis === 'x' ? hingeEnd * swingSide : -hingeEnd * swingSide) * Math.PI * 0.48;

  // Determine which local Z side (+1 or -1) faces the exterior (opposite swingSide along wall normal)
  const extZSign =
    door.axis === 'z'
      ? Math.sin(baseRotY) * -swingSide >= 0
        ? 1
        : -1
      : Math.cos(baseRotY) * -swingSide >= 0
        ? 1
        : -1;
  const intZSign = -extZSign;

  const currentVal = useRef(isOpen ? openAngle : 0);

  useFrame((_, rawDelta) => {
    const target = isOpen ? openAngle : 0;
    const diff = target - currentVal.current;
    if (Math.abs(diff) < 0.002) {
      if (currentVal.current !== target) {
        currentVal.current = target;
        if (pivotRef.current) pivotRef.current.rotation.y = baseRotY + target;
      }
      return;
    }
    const dt = Math.min(rawDelta, 0.05);
    currentVal.current += diff * Math.min(1, dt * 10);
    if (pivotRef.current) pivotRef.current.rotation.y = baseRotY + currentVal.current;
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onToggle(door.id);
  };

  // 4 non-overlapping rectangular sections forming the leaf around the central glass vision panel
  const leafSections: Array<{ key: string; cx: number; cy: number; w: number; h: number }> = [
    { key: 'left-stile', cx: sideStileW / 2, cy: leafH / 2, w: sideStileW, h: leafH },
    { key: 'right-stile', cx: leafW - sideStileW / 2, cy: leafH / 2, w: sideStileW, h: leafH },
    { key: 'bot-rail', cx: visionCenterX, cy: visionBottom / 2, w: visionW, h: visionBottom },
    { key: 'top-rail', cx: visionCenterX, cy: visionTop + topRailH / 2, w: visionW, h: topRailH },
  ];

  const handleX = leafW - 0.095;

  return (
    <group
      ref={pivotRef}
      position={[hingeX, 0.046, hingeZ]}
      rotation={[0, baseRotY + currentVal.current, 0]}
      onClick={handleClick}
    >
      <MergeStatic>
        {/* Bicolore steel door leaf: exterior RAL 3004 red half + interior crisp white half */}
        {leafSections.map((sec) => (
          <group key={sec.key}>
            <mesh position={[sec.cx, sec.cy, extZSign * (halfT / 2)]} castShadow receiveShadow>
              <boxGeometry args={[sec.w, sec.h, halfT]} />
              <meshStandardMaterial
                color="#7b1c24"
                roughness={0.44}
                metalness={0.14}
                emissive={'#000000'}
                emissiveIntensity={0}
              />
            </mesh>
            <mesh position={[sec.cx, sec.cy, intZSign * (halfT / 2)]} castShadow receiveShadow>
              <boxGeometry args={[sec.w, sec.h, halfT]} />
              <meshStandardMaterial
                color="#f2f0eb"
                roughness={0.62}
                metalness={0.05}
                emissive={'#000000'}
                emissiveIntensity={0}
              />
            </mesh>
          </group>
        ))}

        {/* Slim brushed-stainless glazing bezel around the central vision panel */}
        <mesh position={[visionCenterX - visionW / 2 + bezelT / 2, visionCenterY, 0]}>
          <boxGeometry args={[bezelT, visionH, leafT + 0.008]} />
          <meshStandardMaterial color="#b9c0c7" roughness={0.35} metalness={0.55} />
        </mesh>
        <mesh position={[visionCenterX + visionW / 2 - bezelT / 2, visionCenterY, 0]}>
          <boxGeometry args={[bezelT, visionH, leafT + 0.008]} />
          <meshStandardMaterial color="#b9c0c7" roughness={0.35} metalness={0.55} />
        </mesh>
        <mesh position={[visionCenterX, visionBottom + bezelT / 2, 0]}>
          <boxGeometry args={[visionW, bezelT, leafT + 0.008]} />
          <meshStandardMaterial color="#b9c0c7" roughness={0.35} metalness={0.55} />
        </mesh>
        <mesh position={[visionCenterX, visionTop - bezelT / 2, 0]}>
          <boxGeometry args={[visionW, bezelT, leafT + 0.008]} />
          <meshStandardMaterial color="#b9c0c7" roughness={0.35} metalness={0.55} />
        </mesh>

        {/* Translucent glass pane inside the vision panel */}
        <mesh position={[visionCenterX, visionCenterY, 0]}>
          <boxGeometry args={[visionW - bezelT * 2 + 0.004, visionH - bezelT * 2 + 0.004, 0.018]} />
          <meshStandardMaterial
            color="#a8cadb"
            roughness={0.08}
            metalness={0.18}
            transparent
            opacity={0.32}
          />
        </mesh>

        {/* Exterior & interior brushed stainless vertical escutcheons, lever handles & lock cylinder */}
        {([extZSign, intZSign] as const).map((side) => (
          <group key={`hw-${side}`}>
            {/* Vertical escutcheon plate */}
            <mesh position={[handleX, 0.98, side * (halfT + 0.005)]} castShadow>
              <boxGeometry args={[0.04, 0.22, 0.01]} />
              <meshStandardMaterial
                color={'#d2d6dc'}
                roughness={0.28}
                metalness={0.78}
                emissive={'#000000'}
                emissiveIntensity={0}
              />
            </mesh>
            {/* Lever shank */}
            <mesh position={[handleX, 1.02, side * (halfT + 0.03)]} castShadow>
              <boxGeometry args={[0.022, 0.022, 0.05]} />
              <meshStandardMaterial color="#d2d6dc" roughness={0.26} metalness={0.82} />
            </mesh>
            {/* Horizontal stainless lever pointing toward center of leaf */}
            <mesh position={[handleX - 0.058, 1.02, side * (halfT + 0.052)]} castShadow>
              <boxGeometry args={[0.13, 0.02, 0.018]} />
              <meshStandardMaterial
                color={'#dce0e5'}
                roughness={0.24}
                metalness={0.85}
                emissive={'#000000'}
                emissiveIntensity={0}
              />
            </mesh>
            {/* Lock cylinder below lever */}
            <mesh position={[handleX, 0.925, side * (halfT + 0.012)]}>
              <boxGeometry args={[0.018, 0.032, 0.012]} />
              <meshStandardMaterial color="#8d949e" roughness={0.35} metalness={0.75} />
            </mesh>
          </group>
        ))}

        {/* 3 reinforced hinge barrels (paumelles renforcées) on the interior hinge edge */}
        {[0.28, 1.02, 1.76].map((hy) => (
          <mesh key={`hinge-${hy}`} position={[0.008, hy, intZSign * (halfT + 0.008)]} castShadow>
            <cylinderGeometry args={[0.011, 0.011, 0.11, 10]} />
            <meshStandardMaterial color="#b6bcc4" roughness={0.32} metalness={0.75} />
          </mesh>
        ))}

      </MergeStatic>
    </group>
  );
}

/**
 * Interactive glass sliding patio door (baie vitrée), as drawn on EXE-3:
 * - 2-panel (< 3.6 m, e.g. House 9 north 1.80 m "Coulissante"): fixed panel 0 + panel 1 sliding over it (50% clear).
 * - 4-panel (>= 3.6 m, House 9 east 4.20 m "Baie 2 coulissante + 2 fixe"): outer panels 0 and 3 fixed, the two
 *   middle panels slide outward over them, opening the middle half of the bay.
 */
function InteractiveGlassSlider({
  door,
  isOpen,
  joineryColor,
  isHighlighted = false,
  onToggle,
}: {
  door: Doorway2D;
  isOpen: boolean;
  joineryColor: string;
  isHighlighted?: boolean;
  onToggle: (id: string) => void;
}) {
  const panelRefs = useRef<(THREE.Group | null)[]>([]);

  const innerW = Math.max(0.6, door.width - 0.11);
  const leafH = 2.065;
  const panels = door.width >= 3.6 ? 4 : 2;
  const overlap = 0.028;
  const panelSpan = innerW / panels;
  const panelW = panelSpan + overlap;
  const stileW = 0.045;
  const railH = 0.05;
  const frameD = 0.042;

  const panelMeta = useMemo(() => {
    const out: { closedX: number; openX: number; width: number; trackZ: number; sliding: boolean; handleSide: -1 | 1 }[] = [];
    for (let i = 0; i < panels; i++) {
      const p0 = Math.max(-innerW / 2, -innerW / 2 + i * panelSpan - (i > 0 ? overlap / 2 : 0));
      const p1 = Math.min(innerW / 2, p0 + panelW);
      out.push({ closedX: (p0 + p1) / 2, openX: (p0 + p1) / 2, width: p1 - p0, trackZ: -0.026, sliding: false, handleSide: -1 });
    }
    if (panels === 2 && door.slideMode === 'pocket-both') {
      // Galandage: 2 leaves meet in the middle (no overlap) on the wall's centre track and each slides
      // fully into a cavity in the wall on its own side, leaving the whole opening clear.
      const half = innerW / 2;
      // Open = fully inside the wall cavity: 6 cm past the jamb so the leaf's stile never shows in the reveal
      const tuck = 0.06;
      out[0] = { closedX: -half / 2, openX: -half / 2 - half - tuck, width: half, trackZ: 0, sliding: true, handleSide: 1 };
      out[1] = { closedX: half / 2, openX: half / 2 + half + tuck, width: half, trackZ: 0, sliding: true, handleSide: -1 };
    } else if (panels === 2) {
      out[1] = { ...out[1], sliding: true, trackZ: 0.026, openX: out[0].closedX + 0.014, handleSide: -1 };
    } else {
      out[1] = { ...out[1], sliding: true, trackZ: 0.026, openX: out[0].closedX + 0.014, handleSide: 1 };
      out[2] = { ...out[2], sliding: true, trackZ: 0.026, openX: out[3].closedX - 0.014, handleSide: -1 };
    }
    return out;
  }, [innerW, panels, panelSpan, panelW, door.slideMode]);

  const progress = useRef(isOpen ? 1 : 0);

  useFrame((_, rawDelta) => {
    const target = isOpen ? 1 : 0;
    const diff = target - progress.current;
    if (Math.abs(diff) < 0.002) {
      if (progress.current !== target) {
        progress.current = target;
      } else {
        return;
      }
    } else {
      const dt = Math.min(rawDelta, 0.05);
      progress.current += diff * Math.min(1, dt * 8);
    }
    const t = progress.current;
    panelMeta.forEach((m, i) => {
      const g = panelRefs.current[i];
      if (g && m.sliding) g.position.x = THREE.MathUtils.lerp(m.closedX, m.openX, t);
    });
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onToggle(door.id);
  };

  const renderPanel = (idx: number) => {
    const meta = panelMeta[idx];
    const pw = meta.width;
    const glassW = Math.max(0.15, pw - stileW * 2);
    const glassH = Math.max(0.2, leafH - railH * 2);
    const initialX = meta.sliding ? THREE.MathUtils.lerp(meta.closedX, meta.openX, progress.current) : meta.closedX;
    const emissive = '#000000';
    const emissiveInt = 0;

    return (
      <group
        key={idx}
        ref={(g) => {
          panelRefs.current[idx] = g;
        }}
        position={[initialX, 0, meta.trackZ]}
        onClick={handleClick}
      >
        <MergeStatic>
          {/* Left & right vertical aluminum stiles */}
          <mesh position={[-pw / 2 + stileW / 2, leafH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[stileW, leafH, frameD]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          <mesh position={[pw / 2 - stileW / 2, leafH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[stileW, leafH, frameD]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          {/* Bottom & top horizontal aluminum rails */}
          <mesh position={[0, railH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[pw, railH, frameD]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          <mesh position={[0, leafH - railH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[pw, railH, frameD]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          {/* Translucent glass pane */}
          <mesh position={[0, leafH / 2, 0]}>
            <boxGeometry args={[glassW, glassH, 0.016]} />
            <meshStandardMaterial color="#9ec5d6" roughness={0.08} metalness={0.15} transparent opacity={0.30} />
          </mesh>
          {/* Vertical pull handle on sliding panel(s) */}
          {meta.sliding && (
            <mesh position={[meta.handleSide * (pw / 2 - stileW * 0.5), 1.08, 0]}>
              <boxGeometry args={[0.028, 0.30, frameD + 0.042]} />
              <meshStandardMaterial
                color={'#262b30'}
                roughness={0.32}
                metalness={0.65}
                emissive={'#000000'}
                emissiveIntensity={0}
              />
            </mesh>
          )}
        </MergeStatic>
      </group>
    );
  };

  return (
    <group
      position={[door.x, 0.03, door.z]}
      rotation={[0, door.axis === 'x' ? 0 : -Math.PI / 2, 0]}
    >
      {panelMeta.map((_, i) => renderPanel(i))}
    </group>
  );
}

/**
 * Interactive inward-swinging glazed French patio door (Porte-fenêtre):
 * - 2-leaf (>= 1.0 m, e.g. Bureau & Suite Parentale 1.60 m, Cuisine & Ch1 1.40 m): both leaves swing inward ~88°.
 * - 1-leaf (< 1.0 m, e.g. House 11 0.60 m Hall door): single inward-swinging glazed leaf.
 */
function InteractiveFrenchDoor({
  door,
  isOpen,
  joineryColor,
  isHighlighted = false,
  onToggle,
}: {
  door: Doorway2D;
  isOpen: boolean;
  joineryColor: string;
  isHighlighted?: boolean;
  onToggle: (id: string) => void;
}) {
  const leftPivotRef = useRef<THREE.Group | null>(null);
  const rightPivotRef = useRef<THREE.Group | null>(null);

  const isDouble = door.width >= 1.0;
  const innerW = Math.max(0.45, door.width - 0.11);
  const leafW = isDouble ? innerW / 2 - 0.004 : innerW;
  const leafH = 2.065;
  const leafT = 0.048;
  const kickH = 0.16;
  const stileW = 0.055;
  const topRailH = 0.055;

  // Map world inward swingSide into this group's local +Z axis
  const localInward = door.axis === 'x' ? (door.swingSide ?? 1) : -(door.swingSide ?? -1);
  const hingeLocalZ = localInward * 0.09;
  const leftOpenAngle = -localInward * Math.PI * 0.49;
  const rightOpenAngle = localInward * Math.PI * 0.49;

  const progress = useRef(isOpen ? 1 : 0);

  useFrame((_, rawDelta) => {
    const target = isOpen ? 1 : 0;
    const diff = target - progress.current;
    if (Math.abs(diff) < 0.002) {
      if (progress.current !== target) {
        progress.current = target;
      } else {
        return;
      }
    } else {
      const dt = Math.min(rawDelta, 0.05);
      progress.current += diff * Math.min(1, dt * 9);
    }
    if (leftPivotRef.current) {
      leftPivotRef.current.rotation.y = progress.current * leftOpenAngle;
    }
    if (rightPivotRef.current) {
      rightPivotRef.current.rotation.y = progress.current * rightOpenAngle;
    }
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onToggle(door.id);
  };

  const glassW = Math.max(0.15, leafW - stileW * 2);
  const glassH = Math.max(0.2, leafH - kickH - topRailH);
  const glassY = kickH + glassH / 2;
  const emissive = '#000000';
  const emissiveInt = 0;

  const renderLeaf = (dir: 1 | -1, withHandle: boolean) => {
    const cx = dir * (leafW / 2);
    const handleX = dir * (leafW - 0.06);
    return (
      <group onClick={handleClick}>
        <MergeStatic>
          {/* Bottom kickplate */}
          <mesh position={[cx, kickH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[leafW, kickH, leafT]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          {/* Top rail */}
          <mesh position={[cx, leafH - topRailH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[leafW, topRailH, leafT]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          {/* Outer & inner vertical stiles */}
          <mesh position={[cx - leafW / 2 + stileW / 2, glassY, 0]} castShadow receiveShadow>
            <boxGeometry args={[stileW, glassH, leafT]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          <mesh position={[cx + leafW / 2 - stileW / 2, glassY, 0]} castShadow receiveShadow>
            <boxGeometry args={[stileW, glassH, leafT]} />
            <meshStandardMaterial color={joineryColor} roughness={0.42} metalness={0.35} emissive={emissive} emissiveIntensity={emissiveInt} />
          </mesh>
          {/* Translucent glass pane */}
          <mesh position={[cx, glassY, 0]}>
            <boxGeometry args={[glassW, glassH, 0.016]} />
            <meshStandardMaterial color="#9ec5d6" roughness={0.08} metalness={0.15} transparent opacity={0.32} />
          </mesh>
          {/* Handle near meeting edge */}
          {withHandle && (
            <mesh position={[handleX, 1.05, 0]}>
              <boxGeometry args={[0.028, 0.14, leafT + 0.055]} />
              <meshStandardMaterial
                color={'#262b30'}
                roughness={0.32}
                metalness={0.65}
                emissive={'#000000'}
                emissiveIntensity={0}
              />
            </mesh>
          )}
        </MergeStatic>
      </group>
    );
  };

  return (
    <group
      position={[door.x, 0.03, door.z]}
      rotation={[0, door.axis === 'x' ? 0 : -Math.PI / 2, 0]}
    >
      {/* Left leaf (or single leaf) hinged at -innerW/2 */}
      <group
        ref={leftPivotRef}
        position={[-innerW / 2, 0, hingeLocalZ]}
        rotation={[0, progress.current * leftOpenAngle, 0]}
      >
        {renderLeaf(1, true)}
      </group>
      {/* Right leaf (2-leaf French patio doors) hinged at +innerW/2 */}
      {isDouble && (
        <group
          ref={rightPivotRef}
          position={[innerW / 2, 0, hingeLocalZ]}
          rotation={[0, progress.current * rightOpenAngle, 0]}
        >
          {renderLeaf(-1, false)}
        </group>
      )}
    </group>
  );
}

function InteractiveDoorsLayer({
  houses,
  terrain,
  collisionMaps,
  openDoorIds,
  activeHouseId,
  exteriorOnly = false,
  highlightedDoorId = null,
  onToggleDoor,
}: {
  houses: HouseMeta[];
  terrain: TerrainData;
  collisionMaps: Map<number, HouseCollisionMap>;
  openDoorIds: ReadonlySet<string>;
  activeHouseId?: number | null;
  exteriorOnly?: boolean;
  highlightedDoorId?: string | null;
  onToggleDoor: (id: string) => void;
}) {
  // Interior doors in both houses are solid wood (Menno 16/12): oak veneer, the same maps as the PAX doors.
  const interiorDoorWood = useMemo(() => getFinishPbrMaps('kitchen-natural-oak'), []);
  return (
    <>
      {houses.map((house) => {
        if (!exteriorOnly && activeHouseId !== undefined && activeHouseId !== null && house.id !== activeHouseId) {
          return null;
        }
        const map = collisionMaps.get(house.id);
        if (!map) return null;
        const swinging = map.doorways.filter(
          (d) => d.isSwinging && (!exteriorOnly || d.kind === 'exterior')
        );
        if (swinging.length === 0) return null;
        const baseY =
          sampleTerrainY(terrain, house.placement.x, house.placement.z) +
          house.placement.yOffsetAboveTerrain;
        const rotRad = (house.placement.rotationDeg * Math.PI) / 180;
        const joineryColor = house.id === 11 ? '#3c4146' : H9_JOINERY_RAL5015;
        return (
          <group
            key={`doors-${house.id}`}
            position={[house.placement.x, baseY, house.placement.z]}
            rotation={[0, rotRad, 0]}
          >
            {swinging.map((door) =>
              door.doorType === 'double-garage' ? (
                <InteractiveDoubleGarageDoor
                  key={door.id}
                  door={door}
                  isOpen={openDoorIds.has(door.id)}
                  isHighlighted={!exteriorOnly && highlightedDoorId === door.id}
                  onToggle={onToggleDoor}
                />
              ) : door.doorType === 'glass-slider' ? (
                <InteractiveGlassSlider
                  key={door.id}
                  door={door}
                  isOpen={openDoorIds.has(door.id)}
                  joineryColor={joineryColor}
                  isHighlighted={!exteriorOnly && highlightedDoorId === door.id}
                  onToggle={onToggleDoor}
                />
              ) : door.doorType === 'french-door' ? (
                <InteractiveFrenchDoor
                  key={door.id}
                  door={door}
                  isOpen={openDoorIds.has(door.id)}
                  joineryColor={joineryColor}
                  isHighlighted={!exteriorOnly && highlightedDoorId === door.id}
                  onToggle={onToggleDoor}
                />
              ) : door.doorType === 'front-tierce' ? (
                <InteractiveFrontTierceDoor
                  key={door.id}
                  door={door}
                  isOpen={openDoorIds.has(door.id)}
                  isHighlighted={!exteriorOnly && highlightedDoorId === door.id}
                  onToggle={onToggleDoor}
                />
              ) : (
                <InteractiveDoorLeaf
                  key={door.id}
                  door={door}
                  isOpen={openDoorIds.has(door.id)}
                  isFrontRed={house.id === 11 && door.kind === 'exterior' && door.axis === 'z'}
                  leafColor={
                    house.id === 9 && door.kind === 'exterior' && door.doorType === 'half-glazed'
                      ? H9_JOINERY_RAL5015
                      : undefined
                  }
                  woodPbr={door.kind === 'interior' ? interiorDoorWood : null}
                  isHighlighted={!exteriorOnly && highlightedDoorId === door.id}
                  onToggle={onToggleDoor}
                />
              )
            )}
          </group>
        );
      })}
    </>
  );
}

/** Auto-open zone: depth either side of the door plane (m). Close again beyond the larger zone. */
const AUTO_DOOR_OPEN_M = 1.1;
const AUTO_DOOR_CLOSE_M = 2.4;

function WalkController({
  houses,
  terrain,
  eyeHeightM,
  walkSpeedMps,
  ghostMode,
  collisionMaps,
  openDoorIdsRef,
  onToggleDoor,
  autoDoorStateRef,
  onSetDoorsOpen,
  onNearbyDoorChange,
  onActiveHouseChange,
  onIndoorChange,
  teleportTarget,
  walkDestinationRef,
  walkerPoseRef,
  joystickRef,
  dragMovedRef,
  onClearWalkDestination,
  onLocationChange,
  cameraSnapshotRef,
  cameraFlightTarget,
  onUserCameraInterrupt,
}: {
  houses: HouseMeta[];
  terrain: TerrainData;
  eyeHeightM: number;
  walkSpeedMps: number;
  ghostMode: boolean;
  collisionMaps: Map<number, HouseCollisionMap>;
  openDoorIdsRef: MutableRefObject<Set<string>>;
  onToggleDoor: (id: string) => void;
  autoDoorStateRef: MutableRefObject<AutoDoorState>;
  onSetDoorsOpen: (open: string[], close: string[]) => void;
  onNearbyDoorChange?: (door: NearbyDoorPrompt | null) => void;
  onActiveHouseChange?: (houseId: number | null) => void;
  /** True while the walker stands in an interior room (not a terrace or the garden). */
  onIndoorChange?: (indoors: boolean) => void;
  teleportTarget: [number, number] | null;
  walkDestinationRef: MutableRefObject<THREE.Vector3 | null>;
  walkerPoseRef: MutableRefObject<WalkerPose>;
  joystickRef: MutableRefObject<JoystickInput>;
  dragMovedRef: MutableRefObject<boolean>;
  onClearWalkDestination: () => void;
  onLocationChange: (label: string) => void;
  cameraSnapshotRef?: MutableRefObject<CameraSnapshot>;
  cameraFlightTarget?: CameraFlightTarget | null;
  onUserCameraInterrupt?: () => void;
}) {
  const { camera, gl } = useThree();
  const initialPose = useMemo(() => {
    const startPos = camera.position.clone();
    const lookDir = new THREE.Vector3();
    camera.getWorldDirection(lookDir);
    const horizLen = Math.hypot(lookDir.x, lookDir.z);
    let startYaw: number;
    let startPitch: number;
    if (horizLen >= 0.05) {
      startYaw = Math.atan2(-lookDir.x, -lookDir.z);
      startPitch = Math.max(-1.25, Math.min(1.25, Math.asin(Math.max(-1, Math.min(1, lookDir.y)))));
    } else {
      const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
      startYaw = Math.atan2(-camUp.x, -camUp.z);
      startPitch = -1.2;
    }
    return { startPos, startYaw, startPitch, horizLen, lookDir };
    // Intentionally captured once on mount so Walk starts from the exact live camera pose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const yaw = useRef(initialPose.startYaw);
  const pitch = useRef(initialPose.startPitch);
  const targetYaw = useRef(initialPose.startYaw);
  const targetPitch = useRef(initialPose.startPitch);
  const activeLookPtrId = useRef<number | null>(null);
  const lastPtr = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const ptrTravel = useRef(0);
  const pos = useRef(initialPose.startPos.clone());
  const lastRoomLabel = useRef('');
  const lastIndoors = useRef(false);
  const stuckFrames = useRef(0);
  const lastAlignSeq = useRef(navInput.alignNorthSeq);
  const lastDoorInteractSeq = useRef(navInput.doorInteractSeq);
  const lastNearbyDoorKey = useRef<string>('');
  const windowRay = useRef(new THREE.Raycaster());
  const windowRayDir = useRef(new THREE.Vector3());
  const windowHits = useRef<THREE.Intersection[]>([]);
  const lastActiveHouseId = useRef<number | null | undefined>(undefined);
  const alignNorthActive = useRef(false);
  // Pre-allocated scratch vectors (zero per-frame GC allocations for locked 60fps on mobile!)
  const forwardVec = useRef(new THREE.Vector3());
  const rightVec = useRef(new THREE.Vector3());
  const moveVec = useRef(new THREE.Vector3());
  const dirVec = useRef(new THREE.Vector3());
  const walkFlightRef = useRef<{
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startYaw: number;
    endYaw: number;
    startPitch: number;
    endPitch: number;
    startTime: number;
    durationMs: number;
  } | null>(null);

  // Smooth entry transition when switching from Orbit or 2D Plan into Walk mode (zero jump!)
  useEffect(() => {
    if (teleportTarget) return;
    if (cameraFlightTarget && cameraFlightTarget.mode === 'walk') return;

    const { startPos, startYaw, startPitch, horizLen, lookDir } = initialPose;
    const groundHere = getFloorYAt(startPos.x, startPos.z, houses, terrain);
    const heightAboveGround = startPos.y - groundHere;

    let landX = startPos.x;
    let landZ = startPos.z;
    let endPitch = Math.max(-0.22, Math.min(0.22, startPitch));
    let durationMs = Math.max(320, Math.min(650, Math.round(Math.abs(heightAboveGround - eyeHeightM) * 55 + 280)));

    // If user entered Walk from a high aerial Orbit or 2D Plan view (>18m up), glide smoothly
    // down toward what they were looking at instead of dropping in a distant field
    if (heightAboveGround > 18 && cameraSnapshotRef?.current) {
      const [tx, , tz] = cameraSnapshotRef.current.target;
      if (horizLen >= 0.05) {
        const fx = lookDir.x / horizLen;
        const fz = lookDir.z / horizLen;
        landX = tx - fx * 6;
        landZ = tz - fz * 6;
      } else {
        landX = tx;
        landZ = tz;
      }
      endPitch = -0.04;
      durationMs = 750;
    }

    landX = Math.max(terrain.minX + 5, Math.min(terrain.maxX - 5, landX));
    landZ = Math.max(terrain.minZ + 5, Math.min(terrain.maxZ - 5, landZ));
    const resolved = resolveWorldWalkCollision(landX, landZ, houses, collisionMaps, { ghostMode });
    const endY = getFloorYAt(resolved.x, resolved.z, houses, terrain) + eyeHeightM;

    walkFlightRef.current = {
      startPos: startPos.clone(),
      endPos: new THREE.Vector3(resolved.x, endY, resolved.z),
      startYaw,
      endYaw: startYaw,
      startPitch,
      endPitch,
      startTime: performance.now(),
      durationMs,
    };
    // Run only once on mount when entering Walk mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastFlightSeq = useRef(0);

  // Smooth flight (or instant front-door placement when durationMs <= 0) to a Walk target
  useEffect(() => {
    if (!cameraFlightTarget || cameraFlightTarget.mode !== 'walk') return;
    if (cameraFlightTarget.seq === lastFlightSeq.current) return;
    lastFlightSeq.current = cameraFlightTarget.seq;
    const [px, py, pz] = cameraFlightTarget.pos;
    const [tx, ty, tz] = cameraFlightTarget.target;
    const dx = tx - px;
    const dy = ty - py;
    const dz = tz - pz;
    const horiz = Math.max(0.001, Math.hypot(dx, dz));
    const endYaw = Math.atan2(-dx, -dz);
    const endPitch = Math.max(-1.25, Math.min(1.25, Math.atan2(dy, horiz)));

    if ((cameraFlightTarget.durationMs ?? 1200) <= 0) {
      walkFlightRef.current = null;
      const resolved = resolveWorldWalkCollision(px, pz, houses, collisionMaps, { ghostMode });
      pos.current.set(resolved.x, py, resolved.z);
      yaw.current = endYaw;
      targetYaw.current = endYaw;
      pitch.current = endPitch;
      targetPitch.current = endPitch;
      camera.position.copy(pos.current);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = endYaw;
      camera.rotation.x = endPitch;
      camera.rotation.z = 0;
      setCameraAzimuthDeg((-endYaw * 180) / Math.PI);
      if (walkDestinationRef.current) onClearWalkDestination();
      return;
    }

    const startPos = camera.position.clone();
    const startYaw = yaw.current;
    const twoPi = Math.PI * 2;
    const deltaYaw = ((((endYaw - startYaw + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
    walkFlightRef.current = {
      startPos,
      endPos: new THREE.Vector3(px, py, pz),
      startYaw,
      endYaw: startYaw + deltaYaw,
      startPitch: pitch.current,
      endPitch,
      startTime: performance.now(),
      durationMs: Math.max(250, cameraFlightTarget.durationMs ?? 1200),
    };
    if (walkDestinationRef.current) onClearWalkDestination();
  }, [cameraFlightTarget, camera, houses, collisionMaps, ghostMode, walkDestinationRef, onClearWalkDestination]);

  // Apply teleport target (e.g. from 2D Plan click, Minimap tap, or House focus button)
  useEffect(() => {
    if (!teleportTarget) return;
    walkFlightRef.current = null;
    const [tx, tz] = teleportTarget;
    const resolved = resolveWorldWalkCollision(tx, tz, houses, collisionMaps, { ghostMode });
    const floorY = getFloorYAt(resolved.x, resolved.z, houses, terrain);
    pos.current.set(resolved.x, floorY + eyeHeightM, resolved.z);
    // Level horizon when arriving from top-down 2D Plan (where camera looked straight down at -1.2 rad)
    if (Math.abs(pitch.current) > 0.35 || Math.abs(targetPitch.current) > 0.35) {
      pitch.current = 0;
      targetPitch.current = 0;
    }
    camera.position.copy(pos.current);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw.current;
    camera.rotation.x = pitch.current;
    camera.rotation.z = 0;
    if (walkDestinationRef.current) onClearWalkDestination();
  }, [teleportTarget, houses, terrain, eyeHeightM, camera, collisionMaps, ghostMode, walkDestinationRef, onClearWalkDestination]);

  // PointerId-isolated 60fps drag-to-look (locks touch-action: none so mobile browsers never steal swipes!)
  useEffect(() => {
    const dom = gl.domElement;
    const prevTouchAction = dom.style.touchAction;
    dom.style.touchAction = 'none';

    const onDown = (e: PointerEvent) => {
      if (activeLookPtrId.current !== null) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest?.('[data-walk-joystick="true"]')) return;
      activeLookPtrId.current = e.pointerId;
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // ignore if synthetic/unsupported
      }
      lastPtr.current = { x: e.clientX, y: e.clientY };
      ptrTravel.current = 0;
      dragMovedRef.current = false;
      alignNorthActive.current = false;
      if (walkFlightRef.current) {
        walkFlightRef.current = null;
      }
      onUserCameraInterrupt?.();
    };
    const onMove = (e: PointerEvent) => {
      if (activeLookPtrId.current !== e.pointerId) return;
      if (itemDragLock.active) {
        // A furniture drag owns this pointer: keep the view still, and mark it as a drag (not a click-to-walk).
        lastPtr.current = { x: e.clientX, y: e.clientY };
        dragMovedRef.current = true;
        return;
      }
      const dx = e.clientX - lastPtr.current.x;
      const dy = e.clientY - lastPtr.current.y;
      lastPtr.current = { x: e.clientX, y: e.clientY };
      ptrTravel.current += Math.hypot(dx, dy);
      if (ptrTravel.current > 8) {
        dragMovedRef.current = true;
      }
      // Natural mobile game sensitivity (smoothly damped in useFrame)
      const sens = e.pointerType === 'touch' ? 0.0062 : 0.0045;
      targetYaw.current -= dx * sens;
      targetPitch.current = Math.max(-1.25, Math.min(1.25, targetPitch.current - dy * (sens * 0.85)));
    };
    const onUp = (e: PointerEvent) => {
      if (activeLookPtrId.current !== e.pointerId) return;
      activeLookPtrId.current = null;
      try {
        if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    dom.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    return () => {
      dom.style.touchAction = prevTouchAction;
      dom.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [gl, dragMovedRef, onUserCameraInterrupt]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const nav = getNavAxes();

    if (hasActiveNavInput(nav) && walkFlightRef.current) {
      walkFlightRef.current = null;
      onUserCameraInterrupt?.();
    }

    // Smooth cinematic flight for Walk bookmarks / Guided Tour
    if (walkFlightRef.current) {
      const fl = walkFlightRef.current;
      const u = Math.min(1, (performance.now() - fl.startTime) / fl.durationMs);
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      pos.current.lerpVectors(fl.startPos, fl.endPos, e);
      yaw.current = fl.startYaw + (fl.endYaw - fl.startYaw) * e;
      pitch.current = fl.startPitch + (fl.endPitch - fl.startPitch) * e;
      targetYaw.current = yaw.current;
      targetPitch.current = pitch.current;

      camera.position.copy(pos.current);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = yaw.current;
      camera.rotation.x = pitch.current;
      camera.rotation.z = 0;

      if (u >= 1) {
        walkFlightRef.current = null;
      }

      setCameraAzimuthDeg((-yaw.current * 180) / Math.PI);
      const loc = locateWalkerRoom(pos.current.x, pos.current.z, houses);
      walkerPoseRef.current.x = pos.current.x;
      walkerPoseRef.current.z = pos.current.z;
      walkerPoseRef.current.yaw = yaw.current;
      walkerPoseRef.current.houseId = loc ? loc.houseId : null;
      walkerPoseRef.current.roomName = loc ? loc.roomName : null;

      if (cameraSnapshotRef) {
        dirVec.current.set(0, 0, -1).applyEuler(camera.rotation);
        cameraSnapshotRef.current = {
          pos: [pos.current.x, pos.current.y, pos.current.z],
          target: [
            pos.current.x + dirVec.current.x * 5,
            pos.current.y + dirVec.current.y * 5,
            pos.current.z + dirVec.current.z * 5,
          ],
          mode: 'walk',
        };
      }
      return;
    }

    // Handle CompassRose click-to-align-North
    if (navInput.alignNorthSeq !== lastAlignSeq.current) {
      lastAlignSeq.current = navInput.alignNorthSeq;
      alignNorthActive.current = true;
    }

    if (nav.yaw !== 0) {
      alignNorthActive.current = false;
      targetYaw.current += nav.yaw * (nav.fast ? 2.2 : 1.5) * dt;
    } else if (alignNorthActive.current) {
      const twoPi = Math.PI * 2;
      const wrapped = ((((targetYaw.current + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
      if (Math.abs(wrapped) < 0.005) {
        targetYaw.current -= wrapped;
        alignNorthActive.current = false;
      } else {
        targetYaw.current -= wrapped * Math.min(1, dt * 8);
      }
    }

    // Q/E, PageUp/PageDown, or NavControlPad Up/Down tilts view pitch in Walk mode
    if (nav.up !== 0) {
      targetPitch.current = Math.max(-1.25, Math.min(1.25, targetPitch.current + nav.up * 1.1 * dt));
    }

    // Silky exponential camera-look damping (frame-rate independent, feels locked 60fps!)
    const lookSmooth = 1 - Math.exp(-26 * dt);
    yaw.current += (targetYaw.current - yaw.current) * lookSmooth;
    pitch.current += (targetPitch.current - pitch.current) * lookSmooth;

    const sinY = Math.sin(yaw.current);
    const cosY = Math.cos(yaw.current);
    const forward = forwardVec.current.set(-sinY, 0, -cosY);
    const right = rightVec.current.set(cosY, 0, -sinY);
    const move = moveVec.current.set(0, 0, 0);

    if (nav.forward !== 0 || nav.right !== 0) {
      if (walkDestinationRef.current) onClearWalkDestination();
      move.addScaledVector(forward, nav.forward);
      move.addScaledVector(right, nav.right);
    }

    // Analog virtual thumbstick input
    const jx = joystickRef.current.x;
    const jy = joystickRef.current.y;
    const joyMag = Math.hypot(jx, jy);
    if (joyMag > 0.02) {
      if (walkDestinationRef.current) onClearWalkDestination();
      move.addScaledVector(forward, jy);
      move.addScaledVector(right, jx);
    }

    let nextX = pos.current.x;
    let nextZ = pos.current.z;
    const walkDestination = walkDestinationRef.current;
    const effectiveSpeed = walkSpeedMps * (nav.fast ? 2.0 : 1);

    if (move.lengthSq() > 0) {
      const mag = move.length();
      const speedScale = joyMag > 0.02 && mag < 1 ? mag : 1;
      move.multiplyScalar((effectiveSpeed * speedScale * dt) / mag);
      nextX += move.x;
      nextZ += move.z;
      stuckFrames.current = 0;
    } else if (walkDestination) {
      const dx = walkDestination.x - pos.current.x;
      const dz = walkDestination.z - pos.current.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.28) {
        onClearWalkDestination();
        stuckFrames.current = 0;
      } else {
        const step = Math.min(dist, effectiveSpeed * dt);
        nextX += (dx / dist) * step;
        nextZ += (dz / dist) * step;
      }
    }

    // Clamp inside terrain bounds
    nextX = Math.max(terrain.minX + 5, Math.min(terrain.maxX - 5, nextX));
    nextZ = Math.max(terrain.minZ + 5, Math.min(terrain.maxZ - 5, nextZ));

    const stepX = nextX - pos.current.x;
    const stepZ = nextZ - pos.current.z;

    // Only run wall collision when horizontal position actually changed.
    // Doorways stay walkable even when closed (doors auto-open as you reach them), and remain
    // interactive via click / Space / 0.
    if (nextX !== pos.current.x || nextZ !== pos.current.z) {
      const resolved = resolveWorldWalkCollision(nextX, nextZ, houses, collisionMaps, {
        ghostMode,
      });
      const movedDist = Math.hypot(resolved.x - pos.current.x, resolved.z - pos.current.z);

      if (walkDestination && resolved.collided && movedDist < 0.005) {
        stuckFrames.current += 1;
        if (stuckFrames.current > 12) {
          onClearWalkDestination();
          stuckFrames.current = 0;
        }
      } else {
        stuckFrames.current = 0;
      }

      pos.current.x = resolved.x;
      pos.current.z = resolved.z;
    }

    // Auto-open: doors open as the walker steps into their passage zone and close again behind
    // them. Doors opened or closed by hand (click / Space / 0) keep the user's choice.
    {
      const moved = stepX !== 0 || stepZ !== 0;
      const nearIds = moved
        ? doorwaysNear(pos.current.x, pos.current.z, houses, collisionMaps, AUTO_DOOR_OPEN_M, 0.2, [stepX, stepZ])
        : new Set<string>();
      const keepIds = doorwaysNear(pos.current.x, pos.current.z, houses, collisionMaps, AUTO_DOOR_CLOSE_M, 0.6);
      const { open, close } = stepAutoDoors(autoDoorStateRef.current, nearIds, keepIds, openDoorIdsRef.current, moved);
      if (open.length > 0 || close.length > 0) onSetDoorsOpen(open, close);
    }

    // Door prompt only when the screen centre is on the door (Skyrim-style ray aim, pitch included)
    const nearest = findNearestDoorway(
      pos.current.x,
      pos.current.z,
      houses,
      collisionMaps,
      2.6,
      [forward.x, forward.z],
      { pitch: pitch.current, eyeHeight: eyeHeightM }
    );
    // Window leaves under the screen centre (same Skyrim rule): ray from the eye, max 2.6 m, no wall in between.
    let aimedLeaf: { key: string; motion: WindowLeafMotion; dist: number } | null = null;
    if (leafRegistry.size > 0) {
      const dir = windowRayDir.current.set(
        -Math.sin(yaw.current) * Math.cos(pitch.current),
        Math.sin(pitch.current),
        -Math.cos(yaw.current) * Math.cos(pitch.current)
      );
      const ray = windowRay.current;
      ray.set(pos.current, dir);
      ray.far = 2.6;
      for (const [houseId, nodes] of leafRegistry) {
        if (nodes.length === 0) continue;
        const hits = windowHits.current;
        hits.length = 0;
        ray.intersectObjects(nodes, true, hits);
        // First hit on a leaf that is drawn (a hidden house or interior is never offered).
        const hit = hits.find((h) => {
          for (let o: THREE.Object3D | null = h.object; o; o = o.parent) if (!o.visible) return false;
          return true;
        });
        if (!hit || (aimedLeaf && hit.distance >= aimedLeaf.dist)) continue;
        const leafNode = findLeafNode(hit.object);
        if (!leafNode) continue;
        const motion0 = leafNode.userData.windowLeaf as WindowLeafMotion;
        // Check walls up to the wall's inner face: back off 35 cm across the wall, more when aiming at a slant.
        const house = houses.find((h) => h.id === houseId);
        const rot = ((house?.placement.rotationDeg ?? 0) * Math.PI) / 180;
        // Wall normal in world XZ (house-local z for walls along x, local x for walls along z).
        const nx = motion0.wallAxis === 'x' ? Math.sin(rot) : Math.cos(rot);
        const nz = motion0.wallAxis === 'x' ? Math.cos(rot) : -Math.sin(rot);
        const horiz = Math.hypot(dir.x, dir.z) || 1;
        const cosA = Math.abs(dir.x * nx + dir.z * nz) / horiz;
        const backM = 0.35 / Math.max(cosA, 0.2);
        const back = Math.max(0, hit.distance - backM) / Math.max(hit.distance, 1e-6);
        const tx = pos.current.x + (hit.point.x - pos.current.x) * back;
        const tz = pos.current.z + (hit.point.z - pos.current.z) * back;
        if (!worldSegmentClear(pos.current.x, pos.current.z, tx, tz, houses, collisionMaps)) continue;
        aimedLeaf = { key: `${houseId}:${motion0.id}`, motion: motion0, dist: hit.distance };
      }
    }
    const doorFirst = nearest && (!aimedLeaf || nearest.dist <= aimedLeaf.dist);
    if (navInput.doorInteractSeq !== lastDoorInteractSeq.current) {
      lastDoorInteractSeq.current = navInput.doorInteractSeq;
      if (nearest && doorFirst) {
        onToggleDoor(nearest.door.id);
      } else if (aimedLeaf) {
        cycleLeaf(aimedLeaf.key, aimedLeaf.motion);
      }
    }
    if (onNearbyDoorChange) {
      if (!doorFirst && aimedLeaf) {
        const step = getLeafStep(aimedLeaf.key);
        const action = leafActionLabel(aimedLeaf.motion, step);
        const nextKey = `win:${aimedLeaf.key}:${step}`;
        if (nextKey !== lastNearbyDoorKey.current) {
          lastNearbyDoorKey.current = nextKey;
          onNearbyDoorChange({ id: `win:${aimedLeaf.key}`, isOpen: step !== 'closed', label: 'Window', action, kind: 'window' });
        }
      } else {
        const isOpen = nearest ? openDoorIdsRef.current.has(nearest.door.id) : false;
        const label = nearest
          ? doorDestinationLabel(nearest.door, nearest.houseId, pos.current.x, pos.current.z, houses)
          : '';
        const nextKey = nearest ? `${nearest.door.id}:${isOpen ? 1 : 0}:${label}` : '';
        if (nextKey !== lastNearbyDoorKey.current) {
          lastNearbyDoorKey.current = nextKey;
          onNearbyDoorChange(nearest ? { id: nearest.door.id, isOpen, label } : null);
        }
      }
    }

    const targetY = getFloorYAt(pos.current.x, pos.current.z, houses, terrain) + eyeHeightM;
    pos.current.y += (targetY - pos.current.y) * Math.min(1, dt * 12);

    camera.position.copy(pos.current);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw.current;
    camera.rotation.x = pitch.current;
    camera.rotation.z = 0;

    // Publish camera azimuth for CompassRose (0° = North, 90° = East, 180° = South, 270° = West)
    setCameraAzimuthDeg((-yaw.current * 180) / Math.PI);

    // Sync live pose for 60fps 2D Minimap (zero React re-renders!)
    const loc = locateWalkerRoom(pos.current.x, pos.current.z, houses);
    walkerPoseRef.current.x = pos.current.x;
    walkerPoseRef.current.z = pos.current.z;
    walkerPoseRef.current.yaw = yaw.current;
    walkerPoseRef.current.houseId = loc ? loc.houseId : null;
    walkerPoseRef.current.roomName = loc ? loc.roomName : null;

    if (onActiveHouseChange) {
      let nearHouseId: number | null = loc ? loc.houseId : null;
      if (nearHouseId === null) {
        let bestDist = 22;
        for (const h of houses) {
          const d = Math.hypot(pos.current.x - h.placement.x, pos.current.z - h.placement.z);
          if (d < bestDist) {
            bestDist = d;
            nearHouseId = h.id;
          }
        }
      }
      if (nearHouseId !== lastActiveHouseId.current) {
        lastActiveHouseId.current = nearHouseId;
        onActiveHouseChange(nearHouseId);
      }
    }

    if (cameraSnapshotRef) {
      _walkDir.set(0, 0, -1).applyEuler(camera.rotation);
      cameraSnapshotRef.current = {
        pos: [pos.current.x, pos.current.y, pos.current.z],
        target: [pos.current.x + _walkDir.x * 5, pos.current.y + _walkDir.y * 5, pos.current.z + _walkDir.z * 5],
        mode: 'walk',
      };
    }

    const indoors = Boolean(loc && !loc.isTerrace);
    if (indoors !== lastIndoors.current) {
      lastIndoors.current = indoors;
      onIndoorChange?.(indoors);
    }

    const label = loc ? `#${loc.houseId} · ${loc.roomName}` : 'Garden';
    if (label !== lastRoomLabel.current) {
      lastRoomLabel.current = label;
      onLocationChange(label);
    }
  });

  return null;
}

const PLAN_POLAR_ANGLE = 0.002;
const PLAN_MOUSE_BUTTONS = {
  LEFT: THREE.MOUSE.PAN,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.ROTATE,
};
const ORBIT_MOUSE_BUTTONS = {
  LEFT: THREE.MOUSE.ROTATE,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.PAN,
};
const PLAN_TOUCHES = {
  ONE: THREE.TOUCH.PAN,
  TWO: THREE.TOUCH.DOLLY_PAN,
};
const ORBIT_TOUCHES = {
  ONE: THREE.TOUCH.ROTATE,
  TWO: THREE.TOUCH.DOLLY_PAN,
};

function OrbitAndPlanRig({
  cameraMode,
  focus,
  focusSeq = 0,
  houses,
  terrain,
  disabled,
  joystickRef,
  cameraSnapshotRef,
  cameraFlightTarget,
  onUserCameraInterrupt,
}: {
  cameraMode: CameraMode;
  focus: FocusTarget;
  focusSeq?: number;
  houses: HouseMeta[];
  terrain: TerrainData;
  disabled: boolean;
  joystickRef?: MutableRefObject<JoystickInput>;
  cameraSnapshotRef?: MutableRefObject<CameraSnapshot>;
  cameraFlightTarget?: CameraFlightTarget | null;
  onUserCameraInterrupt?: () => void;
}) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera } = useThree();
  const desiredPos = useRef<THREE.Vector3 | null>(null);
  const desiredTarget = useRef<THREE.Vector3 | null>(null);
  const lastAlignSeq = useRef(navInput.alignNorthSeq);
  const alignNorthActive = useRef(false);
  const flightRef = useRef<{
    startPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endPos: THREE.Vector3;
    endTarget: THREE.Vector3;
    startTime: number;
    durationMs: number;
  } | null>(null);
  const lastFlightSeq = useRef(0);
  const prevCameraModeRef = useRef<CameraMode>(cameraMode);
  const prevFocusSeqRef = useRef<number>(focusSeq);

  // Scratch vectors & smoothed velocity (zero per-frame allocations)
  const lookDirRef = useRef(new THREE.Vector3());
  const camUpRef = useRef(new THREE.Vector3());
  const fwdRef = useRef(new THREE.Vector3());
  const rightRef = useRef(new THREE.Vector3());
  const offsetRef = useRef(new THREE.Vector3());
  const velRef = useRef(new THREE.Vector3());

  useEffect(() => {
    const prevMode = prevCameraModeRef.current;
    const focusChanged = focusSeq !== prevFocusSeqRef.current;
    prevCameraModeRef.current = cameraMode;
    prevFocusSeqRef.current = focusSeq;

    if (cameraMode === 'walk') return;
    // Skip default focus jump when a bookmark/tour flight is actively targeted
    if (cameraFlightTarget && cameraFlightTarget.seq !== lastFlightSeq.current && cameraFlightTarget.mode === cameraMode) {
      return;
    }
    alignNorthActive.current = false;
    flightRef.current = null;
    desiredPos.current = null;
    desiredTarget.current = null;
    velRef.current.set(0, 0, 0);

    // Mode switch WITHOUT a Site/#9/#11 focus click: stay smoothly at the user's current spot!
    if (!focusChanged && prevMode !== cameraMode) {
      if (prevMode === 'walk' && cameraMode === 'orbit') {
        const startPos = camera.position.clone();
        const dir = new THREE.Vector3();
        camera.getWorldDirection(dir);
        const horizLen = Math.hypot(dir.x, dir.z);
        const fx = horizLen >= 0.01 ? dir.x / horizLen : 0;
        const fz = horizLen >= 0.01 ? dir.z / horizLen : -1;

        // Orbit around the point right in front of where the walker was looking
        const tx = startPos.x + dir.x * 4.5;
        const tz = startPos.z + dir.z * 4.5;
        const groundAtTarget = sampleTerrainY(terrain, tx, tz);
        const ty = Math.max(groundAtTarget + 0.4, startPos.y + dir.y * 4.5);
        const anchorTarget = new THREE.Vector3(tx, ty, tz);

        // Gently pull back & up behind the walker's spot so Orbit feels natural with zero jump
        const endPos = new THREE.Vector3(
          startPos.x - fx * 5.5,
          Math.max(groundAtTarget + 2.6, startPos.y + 3.0),
          startPos.z - fz * 5.5
        );

        if (controlsRef.current) {
          controlsRef.current.target.copy(anchorTarget);
          controlsRef.current.update();
        }
        flightRef.current = {
          startPos,
          startTarget: anchorTarget.clone(),
          endPos,
          endTarget: anchorTarget,
          startTime: performance.now(),
          durationMs: 600,
        };
        return;
      }

      if (cameraMode === 'plan2d') {
        const startPos = camera.position.clone();
        const startTarget = controlsRef.current
          ? controlsRef.current.target.clone()
          : new THREE.Vector3(startPos.x, sampleTerrainY(terrain, startPos.x, startPos.z), startPos.z);
        const tx = prevMode === 'orbit' ? startTarget.x : startPos.x;
        const tz = prevMode === 'orbit' ? startTarget.z : startPos.z;
        const ty = sampleTerrainY(terrain, tx, tz);
        const nearHouse = houses.some(
          (h) => Math.hypot(tx - h.placement.x, tz - h.placement.z) < 22
        );
        const curDist = startPos.distanceTo(startTarget);
        const height = nearHouse
          ? 30
          : prevMode === 'orbit'
            ? Math.max(30, Math.min(115, curDist * 1.15))
            : 42;
        // Start strictly on the north-up PLAN_POLAR_ANGLE axis so OrbitControls' polar lock never fights the glide
        const startHeight =
          prevMode === 'walk'
            ? Math.max(12, height * 0.55)
            : Math.max(12, Math.min(140, Math.abs(startPos.y - ty)));
        const alignedStart = new THREE.Vector3(tx, ty + startHeight, tz + startHeight * PLAN_POLAR_ANGLE);
        const endTarget = new THREE.Vector3(tx, ty, tz);
        const endPos = new THREE.Vector3(tx, ty + height, tz + height * PLAN_POLAR_ANGLE);
        camera.position.copy(alignedStart);
        if (controlsRef.current) {
          controlsRef.current.target.copy(endTarget);
          controlsRef.current.update();
        }
        flightRef.current = {
          startPos: alignedStart,
          startTarget: endTarget.clone(),
          endPos,
          endTarget,
          startTime: performance.now(),
          durationMs: 420,
        };
        return;
      }

      if (prevMode === 'plan2d' && cameraMode === 'orbit') {
        const startPos = camera.position.clone();
        const anchorTarget = controlsRef.current
          ? controlsRef.current.target.clone()
          : new THREE.Vector3(startPos.x, sampleTerrainY(terrain, startPos.x, startPos.z), startPos.z);
        const h = Math.max(12, Math.min(85, startPos.y - anchorTarget.y));
        const endPos = new THREE.Vector3(
          anchorTarget.x + h * 0.55,
          anchorTarget.y + h * 0.65,
          anchorTarget.z + h * 0.55
        );
        flightRef.current = {
          startPos,
          startTarget: anchorTarget.clone(),
          endPos,
          endTarget: anchorTarget,
          startTime: performance.now(),
          durationMs: 650,
        };
        return;
      }
    }

    if (cameraMode === 'plan2d') {
      const h = focus === 'house11'
        ? houses.find((x) => x.id === 11)
        : focus === 'house9'
          ? houses.find((x) => x.id === 9)
          : null;
      const tx = h ? h.placement.x : -6;
      const tz = h ? h.placement.z : -30;
      const ty = sampleTerrainY(terrain, tx, tz);
      const height = h ? 34 : 115;
      desiredTarget.current = new THREE.Vector3(tx, ty, tz);
      desiredPos.current = new THREE.Vector3(tx, ty + height, tz + height * PLAN_POLAR_ANGLE);
      return;
    }

    if (focus === 'site') {
      desiredTarget.current = new THREE.Vector3(-6, -2, -30);
      desiredPos.current = new THREE.Vector3(38, 52, 42);
    } else {
      const h = houses.find((x) => x.id === (focus === 'house9' ? 9 : 11));
      if (!h) return;
      const baseY = sampleTerrainY(terrain, h.placement.x, h.placement.z) + h.placement.yOffsetAboveTerrain;
      // Frame the front door squarely from ~10m out in front of it
      const doorLocal: [number, number] = h.id === 9 ? [-4.9, -1.4] : [-10.34, 5.0];
      const camLocal: [number, number] = h.id === 9 ? [-14.1, 2.6] : [-20.34, 6.2];
      const [tx, tz] = houseLocalXZToWorld(h, doorLocal[0], doorLocal[1]);
      const [cx, cz] = houseLocalXZToWorld(h, camLocal[0], camLocal[1]);
      desiredTarget.current = new THREE.Vector3(tx, baseY + 1.5, tz);
      desiredPos.current = new THREE.Vector3(cx, baseY + (h.id === 9 ? 4.8 : 5.0), cz);
    }
  }, [cameraMode, focus, focusSeq, houses, terrain, cameraFlightTarget, camera]);

  // Trigger smooth cubic flight for bookmark / Guided Tour target
  useEffect(() => {
    if (!cameraFlightTarget || cameraFlightTarget.mode === 'walk') return;
    if (cameraMode === 'walk') return;
    if (cameraFlightTarget.seq === lastFlightSeq.current) return;
    lastFlightSeq.current = cameraFlightTarget.seq;
    desiredPos.current = null;
    desiredTarget.current = null;
    alignNorthActive.current = false;
    velRef.current.set(0, 0, 0);
    const startTarget = controlsRef.current
      ? controlsRef.current.target.clone()
      : new THREE.Vector3(-6, -2, -30);
    flightRef.current = {
      startPos: camera.position.clone(),
      startTarget,
      endPos: new THREE.Vector3(...cameraFlightTarget.pos),
      endTarget: new THREE.Vector3(...cameraFlightTarget.target),
      startTime: performance.now(),
      durationMs: Math.max(250, cameraFlightTarget.durationMs ?? 1400),
    };
  }, [cameraFlightTarget, cameraMode, camera]);

  useFrame((_, rawDelta) => {
    if (cameraMode === 'walk') return;
    const dt = Math.min(0.08, rawDelta);

    const controls = controlsRef.current;
    // Always publish live camera azimuth for CompassRose (uses OrbitControls.getAzimuthalAngle() directly so 3D Orbit & 2D Plan stay 100% gimbal-lock-free!)
    const lookDir = lookDirRef.current;
    camera.getWorldDirection(lookDir);
    const horizLen = Math.hypot(lookDir.x, lookDir.z);
    if (controls) {
      setCameraAzimuthDeg((-controls.getAzimuthalAngle() * 180) / Math.PI);
    } else if (horizLen < 0.01) {
      camUpRef.current.set(0, 1, 0).applyQuaternion(camera.quaternion);
      setCameraAzimuthDeg((Math.atan2(camUpRef.current.x, -camUpRef.current.z) * 180) / Math.PI);
    } else {
      setCameraAzimuthDeg((Math.atan2(lookDir.x, -lookDir.z) * 180) / Math.PI);
    }
    if (!controls) return;

    if (cameraSnapshotRef) {
      cameraSnapshotRef.current = {
        pos: [camera.position.x, camera.position.y, camera.position.z],
        target: [controls.target.x, controls.target.y, controls.target.z],
        mode: cameraMode,
      };
    }

    // Handle CompassRose click-to-align-North
    if (navInput.alignNorthSeq !== lastAlignSeq.current) {
      lastAlignSeq.current = navInput.alignNorthSeq;
      desiredPos.current = null;
      desiredTarget.current = null;
      flightRef.current = null;
      alignNorthActive.current = true;
    }

    const nav = getNavAxes();
    const jx = joystickRef ? joystickRef.current.x : 0;
    const jy = joystickRef ? joystickRef.current.y : 0;
    const joyMag = Math.hypot(jx, jy);
    const active = hasActiveNavInput(nav) || joyMag > 0.02;
    if (active) {
      desiredPos.current = null;
      desiredTarget.current = null;
      if (flightRef.current) {
        flightRef.current = null;
        onUserCameraInterrupt?.();
      }
      alignNorthActive.current = false;
    }

    // Smooth cinematic bookmark / Guided Tour flight
    if (flightRef.current) {
      const fl = flightRef.current;
      const u = Math.min(1, (performance.now() - fl.startTime) / fl.durationMs);
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      camera.position.lerpVectors(fl.startPos, fl.endPos, e);
      controls.target.lerpVectors(fl.startTarget, fl.endTarget, e);
      controls.update();
      if (u >= 1) {
        flightRef.current = null;
      }
      return;
    }

    // Smooth focus preset transition
    if (desiredPos.current && desiredTarget.current) {
      const t = Math.min(1, dt * 5.0);
      camera.position.lerp(desiredPos.current, t);
      controls.target.lerp(desiredTarget.current, t);
      controls.update();
      if (camera.position.distanceTo(desiredPos.current) < 0.25) {
        desiredPos.current = null;
        desiredTarget.current = null;
      }
      return;
    }

    // Smooth spherical rotation due North
    if (alignNorthActive.current) {
      const offset = offsetRef.current.copy(camera.position).sub(controls.target);
      const horiz = Math.hypot(offset.x, offset.z);
      if (horiz < 0.001) {
        alignNorthActive.current = false;
      } else {
        const curAngle = Math.atan2(offset.x, offset.z);
        if (Math.abs(curAngle) < 0.005) {
          offset.x = 0;
          offset.z = horiz;
          camera.position.copy(controls.target).add(offset);
          controls.update();
          alignNorthActive.current = false;
        } else {
          const step = -curAngle * Math.min(1, dt * 8);
          const cos = Math.cos(step);
          const sin = Math.sin(step);
          const nx = offset.x * cos + offset.z * sin;
          const nz = -offset.x * sin + offset.z * cos;
          offset.x = nx;
          offset.z = nz;
          camera.position.copy(controls.target).add(offset);
          controls.update();
        }
      }
      return;
    }

    // Smooth WASD / Arrow / Q-E / NavControlPad / Virtual Thumbstick movement relative to camera heading
    const fwd = fwdRef.current;
    if (horizLen >= 0.01) {
      fwd.set(lookDir.x / horizLen, 0, lookDir.z / horizLen);
    } else {
      const upLen = Math.hypot(camUpRef.current.x, camUpRef.current.z) || 1;
      fwd.set(camUpRef.current.x / upLen, 0, camUpRef.current.z / upLen);
    }
    const right = rightRef.current.set(-fwd.z, 0, fwd.x);

    const dist = camera.position.distanceTo(controls.target);
    const speedScale = nav.fast ? 2.2 : 1.0;
    const panSpeed = Math.max(8, Math.min(64, dist * 0.55)) * speedScale;
    const elevSpeed = Math.max(6, Math.min(48, dist * 0.45)) * speedScale;

    const fwdInput = nav.forward + (joyMag > 0.02 ? jy : 0);
    const rightInput = nav.right + (joyMag > 0.02 ? jx : 0);
    let moveX = fwd.x * fwdInput + right.x * rightInput;
    let moveZ = fwd.z * fwdInput + right.z * rightInput;
    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 1) {
      moveX /= moveLen;
      moveZ /= moveLen;
    }

    const vel = velRef.current;
    const smooth = 1 - Math.exp(-12 * dt);
    vel.x += (moveX * panSpeed - vel.x) * smooth;
    vel.y += (nav.up * elevSpeed - vel.y) * smooth;
    vel.z += (moveZ * panSpeed - vel.z) * smooth;

    let dirty = false;

    if (vel.lengthSq() > 0.0004) {
      const dx = vel.x * dt;
      const dz = vel.z * dt;
      const minX = terrain.minX - 25;
      const maxX = terrain.maxX + 25;
      const minZ = terrain.minZ - 25;
      const maxZ = terrain.maxZ + 25;

      const clampedTx = Math.max(minX, Math.min(maxX, controls.target.x + dx));
      const clampedTz = Math.max(minZ, Math.min(maxZ, controls.target.z + dz));
      const appliedDx = clampedTx - controls.target.x;
      const appliedDz = clampedTz - controls.target.z;

      controls.target.x = clampedTx;
      controls.target.z = clampedTz;
      camera.position.x += appliedDx;
      camera.position.z += appliedDz;

      if (Math.abs(vel.y) > 0.01) {
        const horiz = Math.hypot(
          camera.position.x - controls.target.x,
          camera.position.z - controls.target.z
        );
        const minY =
          cameraMode === 'plan2d'
            ? controls.target.y + 8
            : controls.target.y + Math.max(1.5, horiz * 0.05);
        const maxY = controls.target.y + 180;
        camera.position.y = Math.max(minY, Math.min(maxY, camera.position.y + vel.y * dt));
      }

      dirty = true;
    }

    if (nav.yaw !== 0 && cameraMode === 'orbit') {
      const rotStep = nav.yaw * 1.45 * (nav.fast ? 1.5 : 1) * dt;
      const offset = offsetRef.current.copy(camera.position).sub(controls.target);
      const cos = Math.cos(rotStep);
      const sin = Math.sin(rotStep);
      const nx = offset.x * cos + offset.z * sin;
      const nz = -offset.x * sin + offset.z * cos;
      offset.x = nx;
      offset.z = nz;
      camera.position.copy(controls.target).add(offset);
      dirty = true;
    }

    if (dirty) {
      controls.update();
    }
  });

  if (cameraMode === 'walk') return null;

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={!disabled}
      enableRotate={true}
      screenSpacePanning={true}
      mouseButtons={cameraMode === 'plan2d' ? PLAN_MOUSE_BUTTONS : ORBIT_MOUSE_BUTTONS}
      touches={cameraMode === 'plan2d' ? PLAN_TOUCHES : ORBIT_TOUCHES}
      minPolarAngle={cameraMode === 'plan2d' ? PLAN_POLAR_ANGLE : 0}
      maxPolarAngle={cameraMode === 'plan2d' ? PLAN_POLAR_ANGLE : Math.PI / 2 - 0.04}
      minDistance={4}
      maxDistance={680}
      onStart={() => {
        desiredPos.current = null;
        desiredTarget.current = null;
        flightRef.current = null;
        alignNorthActive.current = false;
        onUserCameraInterrupt?.();
      }}
    />
  );
}

/**
 * Smoothly adjusts PerspectiveCamera FOV between Orbit/Plan (48°) and Walk mode (user-chosen walkFovDeg, default 70°).
 * Only calls updateProjectionMatrix() while animating so steady-state cost is zero.
 */
function CameraFovRig({ cameraMode, walkFovDeg }: { cameraMode: CameraMode; walkFovDeg: number }) {
  const { camera } = useThree();
  useFrame((_, rawDelta) => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const targetFov = cameraMode === 'walk' ? walkFovDeg : 48;
    const diff = targetFov - camera.fov;
    if (Math.abs(diff) < 0.05) {
      if (camera.fov !== targetFov) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
      return;
    }
    const dt = Math.min(rawDelta, 0.08);
    camera.fov += diff * Math.min(1, dt * 10);
    camera.updateProjectionMatrix();
  });
  return null;
}

interface Scene3DProps {
  site: SitePayload;
  droneCaptures: DroneCapture[];
  droneTimelinePos: number;
  showDronePhoto: boolean;
  showParcels: boolean;
  showRoofs: boolean;
  showContext: boolean;
  showTechOverlay: boolean;
  /** Plan-mode room labels: on hover (default), always, or off. */
  planLabels?: PlanLabelMode;
  houseOpacity: number;
  focus: FocusTarget;
  focusSeq?: number;
  onFocusHouse?: (target: FocusTarget) => void;
  cameraMode: CameraMode;
  sun: SunState;
  eyeHeightM: number;
  walkSpeedMps: number;
  walkFovDeg?: number;
  ghostMode: boolean;
  lightMode: InteriorLightMode;
  collisionMaps: Map<number, HouseCollisionMap>;
  walkerPoseRef: MutableRefObject<WalkerPose>;
  joystickRef: MutableRefObject<JoystickInput>;
  onLocationChange: (label: string) => void;
  onNearbyDoorChange?: (door: NearbyDoorPrompt | null) => void;
  editableHouseId: number | null;
  teleportTarget: [number, number] | null;
  onTeleportFromPlan: (x: number, z: number) => void;
  placedItems: PlacedItem[];
  selectedItemId: number | null;
  magneticSnap: boolean;
  placingCatalogItem: CatalogItem | null;
  onSelectItem: (item: PlacedItem | null) => void;
  onPreviewTransform: (id: number, patch: Partial<PlacedItem>) => void;
  onCommitTransform: (item: PlacedItem, patch: Partial<PlacedItem>) => void;
  onPlaceAtPoint: (house: HouseMeta, localPt: { x: number; y: number; z: number }) => void;
  // Wave 5: Interior Material & Finish Studio
  roomFinishes?: RoomFinishRecord[];
  selectedFinishRoomId?: string | null;
  finishStudioOpen?: boolean;
  onSelectFinishRoom?: (roomId: string) => void;
  // Phase 2: Super-admin Gaussian Splatting
  activeSplat?: SplatCapture | null;
  splatVisible?: boolean;
  splatOpacity?: number;
  splatAlign?: SplatAlign | null;
  splatGizmoEnabled?: boolean;
  splatGizmoMode?: SplatGizmoMode;
  onSplatAlignChange?: (next: SplatAlign) => void;
  onSplatStatusChange?: (status: { loading: boolean; error: string | null }) => void;
  // Wave 5: Interactive 3D Tape Measure
  measureMode?: boolean;
  measurements?: MeasurementLine[];
  pendingMeasureStart?: MeasurementPoint | null;
  onMeasurePickPoint?: (pt: MeasurementPoint) => void;
  onDeleteMeasurement?: (id: string) => void;

  // Wave 5: Camera Bookmarks & Guided Tour
  cameraSnapshotRef?: MutableRefObject<CameraSnapshot>;
  cameraFlightTarget?: CameraFlightTarget | null;
  onUserCameraInterrupt?: () => void;

  // Wave 5: Outdoor Garden & Landscaping Studio
  gardenItems?: GardenItem[];
  gardenCatalog?: GardenCatalogItem[];
  gardenSimYears?: number;
  gardenEditableHouseId?: number | null;
  selectedGardenItemId?: number | null;
  placingGardenItem?: GardenCatalogItem | null;
  onSelectGardenItem?: (item: GardenItem | null) => void;
  onPlaceGardenAtPoint?: (x: number, z: number) => void;
  onPreviewGardenMove?: (id: number, x: number, z: number) => void;
  onCommitGardenMove?: (item: GardenItem, x: number, z: number) => void;
}

export const Scene3D = memo(function Scene3D({
  site,
  droneCaptures,
  droneTimelinePos,
  showDronePhoto,
  showParcels,
  showRoofs,
  showContext,
  showTechOverlay,
  planLabels = 'hover',
  houseOpacity,
  focus,
  focusSeq = 0,
  onFocusHouse,
  cameraMode,
  sun,
  eyeHeightM,
  walkSpeedMps,
  walkFovDeg = 82,
  ghostMode,
  lightMode,
  collisionMaps,
  walkerPoseRef,
  joystickRef,
  onLocationChange,
  onNearbyDoorChange,
  editableHouseId,
  teleportTarget,
  onTeleportFromPlan,
  placedItems,
  selectedItemId,
  magneticSnap,
  placingCatalogItem,
  onSelectItem,
  onPreviewTransform,
  onCommitTransform,
  onPlaceAtPoint,
  roomFinishes = [],
  selectedFinishRoomId = null,
  finishStudioOpen = false,
  onSelectFinishRoom,
  activeSplat = null,
  splatVisible = false,
  splatOpacity = 1,
  splatAlign = null,
  splatGizmoEnabled = false,
  splatGizmoMode = 'translate',
  onSplatAlignChange,
  onSplatStatusChange,
  measureMode = false,
  measurements = [],
  pendingMeasureStart = null,
  onMeasurePickPoint,
  onDeleteMeasurement,

  cameraSnapshotRef,
  cameraFlightTarget = null,
  onUserCameraInterrupt,

  gardenItems = [],
  gardenCatalog = [],
  gardenSimYears = 0,
  gardenEditableHouseId = null,
  selectedGardenItemId = null,
  placingGardenItem = null,
  onSelectGardenItem,
  onPlaceGardenAtPoint,
  onPreviewGardenMove,
  onCommitGardenMove,
}: Scene3DProps) {
  const [isDraggingItem, setIsDraggingItem] = useState(false);
  const fixtureDragging = useFixtureState((st) => st.dragging);
  const [walkDestVis, setWalkDestVis] = useState<THREE.Vector3 | null>(null);
  const [measureHoverPt, setMeasureHoverPt] = useState<MeasurementPoint | null>(null);
  const [openDoorIds, setOpenDoorIds] = useState<Set<string>>(() => new Set());
  const [activeWalkHouseId, setActiveWalkHouseId] = useState<number | null>(null);
  const [walkerIndoors, setWalkerIndoors] = useState(false);
  // Indoors: outdoor detail is not drawn (OutdoorCulling.tsx). Its shadows stay.
  const indoors = cameraMode === 'walk' && walkerIndoors;
  const [highlightedDoorId, setHighlightedDoorId] = useState<string | null>(null);
  const openDoorIdsRef = useRef<Set<string>>(openDoorIds);
  openDoorIdsRef.current = openDoorIds;

  const autoDoorStateRef = useRef<AutoDoorState>({ auto: new Set(), suppressed: new Set() });
  const handleSetDoorsOpen = useCallback((open: string[], close: string[]) => {
    setOpenDoorIds((prev) => {
      const next = new Set(prev);
      for (const id of open) next.add(id);
      for (const id of close) next.delete(id);
      openDoorIdsRef.current = next;
      return next;
    });
  }, []);

  const handleToggleDoor = (doorId: string) => {
    noteManualDoorToggle(autoDoorStateRef.current, doorId, openDoorIdsRef.current.has(doorId));
    setOpenDoorIds((prev) => {
      const next = new Set(prev);
      if (next.has(doorId)) next.delete(doorId);
      else next.add(doorId);
      openDoorIdsRef.current = next;
      return next;
    });
  };

  const handleNearbyDoorChange = useCallback(
    (door: NearbyDoorPrompt | null) => {
      setHighlightedDoorId(door ? door.id : null);
      onNearbyDoorChange?.(door);
    },
    [onNearbyDoorChange]
  );

  useEffect(() => {
    if (cameraMode !== 'walk') {
      setHighlightedDoorId(null);
      onNearbyDoorChange?.(null);
    }
  }, [cameraMode, onNearbyDoorChange]);

  useEffect(() => {
    if (!measureMode || !pendingMeasureStart) {
      setMeasureHoverPt(null);
    }
  }, [measureMode, pendingMeasureStart]);

  const primaryIdx = Math.max(0, Math.min(droneCaptures.length - 1, Math.round(droneTimelinePos)));
  const activeDrone = droneCaptures[primaryIdx] ?? site.siteConfig.droneCaptures[0];
  const sunInfo = useMemo(
    () => computeSunVector(sun, site.siteConfig.origin.lat, site.siteConfig.origin.lon),
    [sun, site.siteConfig.origin]
  );
  const lightFactor = useMemo(
    () => computeInteriorLightFactor(lightMode, sunInfo.altitudeDeg),
    [lightMode, sunInfo.altitudeDeg]
  );
  const isWinter = sunInfo.isWinterSeason || (showDronePhoto && activeDrone?.id === '2025-02');
  const walkDestRef = useRef<THREE.Vector3 | null>(null);
  const dragMovedRef = useRef(false);

  const fallbackMaps = useMemo(() => {
    if (collisionMaps.size > 0) return collisionMaps;
    const m = new Map<number, HouseCollisionMap>();
    for (const h of site.houses) m.set(h.id, buildHouseCollisionMap(h));
    return m;
  }, [collisionMaps, site.houses]);

  const clearWalkDest = useMemo(
    () => () => {
      if (walkDestRef.current !== null) {
        walkDestRef.current = null;
        setWalkDestVis(null);
      }
    },
    []
  );

  const handleMeasurePick = (pt: THREE.Vector3) => {
    onMeasurePickPoint?.({ x: pt.x, y: pt.y, z: pt.z });
  };

  const handleMeasureHover = (pt: THREE.Vector3) => {
    if (!measureMode || !pendingMeasureStart) return;
    setMeasureHoverPt({ x: pt.x, y: pt.y, z: pt.z });
  };

  const handleSurfaceClick = (pt: THREE.Vector3) => {
    if (measureMode && onMeasurePickPoint) {
      handleMeasurePick(pt);
      return;
    }
    if (placingGardenItem && onPlaceGardenAtPoint) {
      onPlaceGardenAtPoint(pt.x, pt.z);
      return;
    }
    if (cameraMode === 'plan2d') {
      if (editableHouseId) {
        onSelectItem(null);
      } else {
        onTeleportFromPlan(pt.x, pt.z);
      }
    } else if (cameraMode === 'walk') {
      // Ignore drag-to-look releases; only genuine taps initiate walk-to-point
      if (dragMovedRef.current) return;
      const dest = pt.clone();
      walkDestRef.current = dest;
      setWalkDestVis(dest);
    } else {
      onSelectItem(null);
      onSelectGardenItem?.(null);
    }
  };

  const perf = getPerfProfile();
  const bgColor = sunInfo.altitudeDeg > 4 ? '#dbeafe' : sunInfo.altitudeDeg > -4 ? '#1e293b' : '#0b1324';
  const isMobileTouch =
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);

  const itemsByHouse = useMemo(() => {
    const map = new Map<number, PlacedItem[]>();
    for (const it of placedItems) {
      let arr = map.get(it.homeId);
      if (!arr) {
        arr = [];
        map.set(it.homeId, arr);
      }
      arr.push(it);
    }
    return map;
  }, [placedItems]);

  const finishesByHouse = useMemo(() => {
    const map = new Map<number, RoomFinishRecord[]>();
    for (const f of roomFinishes) {
      let arr = map.get(f.homeId);
      if (!arr) {
        arr = [];
        map.set(f.homeId, arr);
      }
      arr.push(f);
    }
    return map;
  }, [roomFinishes]);

  const qualityDpr = useQualityDpr();
  const shadowVersion = `${showRoofs ? 1 : 0}:${isWinter ? 1 : 0}:${houseOpacity.toFixed(2)}:${showContext ? 1 : 0}:${placedItems.length}:${gardenItems.length}:${gardenSimYears}`;

  return (
    <Canvas
      shadows={perf.shadowsProp}
      dpr={qualityDpr ?? perf.dpr}
      // The post FX composer does its own 4× MSAA, so the default framebuffer skips it then.
      gl={{ antialias: perf.antialias && !postFxEnabledAtStart(), powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        // Neutral (Khronos PBR Neutral) keeps paint and wood colours true; ACES greyed them out.
        gl.toneMapping = THREE.NeutralToneMapping;
        gl.toneMappingExposure = 1.0;
      }}
      camera={{ position: [38, 52, 42], fov: 48, near: 0.15, far: 2400 }}
      className={`w-full h-full ${placingCatalogItem || placingGardenItem || measureMode ? 'cursor-crosshair' : ''}`}
    >
      <color attach="background" args={[bgColor]} />
      {!showContext && <fog attach="fog" args={[bgColor, 520, 1350]} />}
      <DynamicSunLight
        sun={sun}
        lat={site.siteConfig.origin.lat}
        lon={site.siteConfig.origin.lon}
        cameraMode={cameraMode}
        focus={focus}
        houses={site.houses}
        shadowVersion={shadowVersion}
      />

      {/* Full 550m-radius 3D terrain with real IGN land-cover (fields, roads, woods, ponds) */}
      <BaseTerrainLayer
        site={site}
        isWinter={isWinter}
        onGroundClick={handleSurfaceClick}
        onGroundHover={measureMode ? handleMeasureHover : undefined}
      />

      {/* Optional bounded drone photo overlay (strictly within its ~200x150m footprint) */}
      {showDronePhoto && (
        <DroneOverlayCrossfade
          terrain={site.terrain}
          captures={droneCaptures}
          houses={site.houses}
          timelinePos={droneTimelinePos}
          onGroundClick={handleSurfaceClick}
        />
      )}

      <Suspense fallback={null}>
        {showParcels && (
          <OutdoorOnly hidden={indoors}>
            <ParcelOutlines parcels={site.siteConfig.parcels} terrain={site.terrain} />
          </OutdoorOnly>
        )}
        {site.houses.map((h) => (
          <HouseModel
            key={h.id}
            house={h}
            terrain={site.terrain}
            showRoof={showRoofs}
            houseOpacity={houseOpacity}
            cameraMode={cameraMode}
            focus={focus}
            showTechOverlay={showTechOverlay}
            planLabels={planLabels}
            isEditableHighlight={editableHouseId === h.id}
            lightFactor={lightFactor}
            items={itemsByHouse.get(h.id) ?? EMPTY_ITEMS}
            roomFinishes={finishesByHouse.get(h.id) ?? EMPTY_FINISHES}
            selectedFinishRoomId={selectedFinishRoomId}
            finishStudioOpen={finishStudioOpen}
            selectedItemId={selectedItemId}
            magneticSnap={magneticSnap}
            placingCatalogItem={placingCatalogItem}
            measureMode={measureMode}
            onFloorClick={handleSurfaceClick}
            onSelectItem={onSelectItem}
            onPreviewTransform={onPreviewTransform}
            onCommitTransform={onCommitTransform}
            onDragActiveChange={setIsDraggingItem}
            onPlaceAtPoint={onPlaceAtPoint}
            onMeasurePick={handleMeasurePick}
            onMeasureHover={handleMeasureHover}

            onSelectFinishRoom={onSelectFinishRoom}
            onFocusHouse={onFocusHouse}
            outdoorDetailHidden={indoors && activeWalkHouseId !== h.id}
            interiorCulled={
              cameraMode === 'walk'
                ? activeWalkHouseId !== h.id
                : cameraMode === 'orbit' &&
                  ((focus === 'house9' && h.id === 11) || (focus === 'house11' && h.id === 9))
            }
          />
        ))}
        {cameraMode !== 'plan2d' && (
          <InteractiveDoorsLayer
            houses={site.houses}
            terrain={site.terrain}
            collisionMaps={fallbackMaps}
            openDoorIds={openDoorIds}
            activeHouseId={cameraMode === 'walk' ? activeWalkHouseId : null}
            exteriorOnly={cameraMode !== 'walk'}
            highlightedDoorId={cameraMode === 'walk' ? highlightedDoorId : null}
            onToggleDoor={(doorId) => {
              if (cameraMode === 'orbit' && onFocusHouse) {
                const targetHouse: FocusTarget | null = doorId.startsWith('h9-')
                  ? 'house9'
                  : doorId.startsWith('h11-')
                    ? 'house11'
                    : null;
                if (targetHouse && focus !== targetHouse) {
                  onFocusHouse(targetHouse);
                  return;
                }
              }
              handleToggleDoor(doorId);
            }}
          />
        )}
        <AdaptiveQuality />
        <PerfProbe />
        <KeepHiddenShadows />
        <CameraFovRig cameraMode={cameraMode} walkFovDeg={walkFovDeg} />
        {showContext && (
          <>
            <OutdoorOnly hidden={indoors}>
              <HamletBuildings
                neighbors={site.siteContext.neighbors}
                terrain={site.terrain}
                sampleTerrainY={sampleTerrainY}
              />
              <HamletWater
                water={site.siteContext.water ?? []}
                terrain={site.terrain}
                sampleTerrainY={sampleTerrainY}
              />
            </OutdoorOnly>
            <HamletVegetation
              trees={site.siteContext.hamletTrees ?? EMPTY_TREES}
              woodlands={site.siteContext.woodlands ?? EMPTY_TREES}
              hedgerows={site.siteContext.hedgerows ?? EMPTY_TREES}
              roads={site.siteContext.roads ?? EMPTY_TREES}
              neighbors={site.siteContext.neighbors}
              houses={site.houses}
              parcels={site.siteConfig.parcels}
              terrain={site.terrain}
              isWinter={isWinter}
              sampleTerrainY={sampleTerrainY}
            />
            <SiteEnvironment
              indoors={indoors}
              siteContext={site.siteContext}
              terrain={site.terrain}
              houses={site.houses}
              isWinter={isWinter}
              sunAltitudeDeg={sunInfo.altitudeDeg}
              lightFactor={lightFactor}
              cameraMode={cameraMode}
            />
          </>
        )}
        <OutdoorOnly hidden={indoors}>
        <GardenLayer3D
          items={gardenItems}
          catalog={gardenCatalog}
          terrain={site.terrain}
          simYears={gardenSimYears}
          isWinter={isWinter}
          sunAltitudeDeg={sunInfo.altitudeDeg}
          editableHouseId={gardenEditableHouseId}
          selectedGardenItemId={selectedGardenItemId}
          onSelectGardenItem={(it) => onSelectGardenItem?.(it)}
          onPreviewGardenMove={(id, x, z) => onPreviewGardenMove?.(id, x, z)}
          onCommitGardenMove={(it, x, z) => onCommitGardenMove?.(it, x, z)}
          onDragActiveChange={setIsDraggingItem}
        />
        </OutdoorOnly>
      </Suspense>

      {(measurements.length > 0 || pendingMeasureStart) && (
        <MeasureOverlay3D
          measurements={measurements}
          pendingStart={pendingMeasureStart}
          hoverPoint={measureMode ? measureHoverPt : null}
          onDeleteMeasurement={(id) => onDeleteMeasurement?.(id)}
        />
      )}

      {activeSplat && splatVisible && splatAlign && (
        <SplatLayer
          splat={activeSplat}
          align={splatAlign}
          opacity={splatOpacity}
          gizmoEnabled={splatGizmoEnabled && cameraMode === 'orbit'}
          gizmoMode={splatGizmoMode}
          onAlignChange={(next) => onSplatAlignChange?.(next)}
          onDragActiveChange={setIsDraggingItem}
          onStatusChange={onSplatStatusChange}
        />
      )}

      {cameraMode === 'walk' && <WalkDestinationRing target={walkDestVis} />}
      <PostEffects walk={cameraMode === 'walk'} houseOpacity={houseOpacity} />

      <OrbitAndPlanRig
        cameraMode={cameraMode}
        focus={focus}
        focusSeq={focusSeq}
        houses={site.houses}
        terrain={site.terrain}
        disabled={isDraggingItem || fixtureDragging}
        joystickRef={joystickRef}
        cameraSnapshotRef={cameraSnapshotRef}
        cameraFlightTarget={cameraFlightTarget}
        onUserCameraInterrupt={onUserCameraInterrupt}
      />
      {cameraMode === 'walk' && (
        <WalkController
          houses={site.houses}
          terrain={site.terrain}
          eyeHeightM={eyeHeightM}
          walkSpeedMps={walkSpeedMps}
          ghostMode={ghostMode}
          collisionMaps={fallbackMaps}
          openDoorIdsRef={openDoorIdsRef}
          onToggleDoor={handleToggleDoor}
          autoDoorStateRef={autoDoorStateRef}
          onSetDoorsOpen={handleSetDoorsOpen}
          onNearbyDoorChange={handleNearbyDoorChange}
          onActiveHouseChange={setActiveWalkHouseId}
          onIndoorChange={setWalkerIndoors}
          teleportTarget={teleportTarget}
          walkDestinationRef={walkDestRef}
          walkerPoseRef={walkerPoseRef}
          joystickRef={joystickRef}
          dragMovedRef={dragMovedRef}
          onClearWalkDestination={clearWalkDest}
          onLocationChange={onLocationChange}
          cameraSnapshotRef={cameraSnapshotRef}
          cameraFlightTarget={cameraFlightTarget}
          onUserCameraInterrupt={onUserCameraInterrupt}
        />
      )}
    </Canvas>
  );
});
