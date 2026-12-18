import { useEffect, useMemo, useRef } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { GardenCatalogItem, GardenItem, GardenSizeSpec } from '../api';
import type { TerrainData } from '../types';
import { sampleTerrainHeight } from '../../server/lib/terrainHeight';

export interface GardenGrowthResult extends GardenSizeSpec {
  progress: number;
  effectiveYears: number;
}

/**
 * Computes smoothly interpolated dimensions for a garden element at a given
 * future year offset (`simYears` in 0..10), respecting `plantedYearOffset`,
 * `growthRate`, and user `scale`.
 */
export function computeGardenGrowth(
  entry: Pick<GardenCatalogItem, 'plantingSize' | 'mature10YrSize' | 'growthRate'>,
  simYears: number,
  plantedYearOffset = 0,
  scale = 1
): GardenGrowthResult {
  const safeScale = Number.isFinite(scale) ? Math.max(0.4, Math.min(2.5, scale)) : 1;
  const safeSim = Number.isFinite(simYears) ? Math.max(0, Math.min(10, simYears)) : 0;
  const safeOffset = Number.isFinite(plantedYearOffset) ? Math.max(-10, Math.min(10, plantedYearOffset)) : 0;
  const effectiveYears = Math.max(0, Math.min(10, safeSim - safeOffset));

  let progress = 0;
  if (entry.growthRate !== 'none') {
    const u = effectiveYears / 10;
    if (entry.growthRate === 'slow') {
      progress = Math.pow(u, 1.25);
    } else if (entry.growthRate === 'fast') {
      progress = 1 - Math.pow(1 - u, 2.0);
    } else {
      progress = 1 - Math.pow(1 - u, 1.35);
    }
  }
  progress = Math.max(0, Math.min(1, progress));

  const lerp = (a: number, b: number) => a + (b - a) * progress;
  return {
    progress,
    effectiveYears,
    heightM: lerp(entry.plantingSize.heightM, entry.mature10YrSize.heightM) * safeScale,
    radiusM: lerp(entry.plantingSize.radiusM, entry.mature10YrSize.radiusM) * safeScale,
    widthM: lerp(entry.plantingSize.widthM, entry.mature10YrSize.widthM) * safeScale,
    depthM: lerp(entry.plantingSize.depthM, entry.mature10YrSize.depthM) * safeScale,
  };
}


/** Dusk/night factor (0 = full day, 1 = dusk/night) driven by SunControls altitude. */
function computeNightFactor(sunAltitudeDeg: number): number {
  if (sunAltitudeDeg >= 8) return 0;
  if (sunAltitudeDeg <= -1) return 1;
  const t = (8 - sunAltitudeDeg) / 9;
  return t * t * (3 - 2 * t);
}

interface TreeMeshProps {
  entry: GardenCatalogItem;
  size: GardenGrowthResult;
  isWinter: boolean;
}

function TreeMesh({ entry, size, isWinter }: TreeMeshProps) {
  const { heightM, radiusM } = size;
  const isBareWinter = isWinter && entry.foliageBehavior === 'deciduous';
  const foliageColor = isWinter ? entry.winterColor : entry.foliageColor;
  const trunkH = Math.max(0.45, heightM * (entry.trunkRatio || 0.36));
  const trunkBottomR = Math.max(0.05, Math.min(0.28, radiusM * 0.11));
  const trunkTopR = trunkBottomR * 0.62;
  const canopyBaseY = trunkH * 0.85;
  const canopyH = Math.max(0.5, heightM - canopyBaseY);

  if (entry.renderKind === 'tree_columnar') {
    // Slender Italian Cypress
    return (
      <group>
        <mesh position={[0, trunkH * 0.5, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[trunkTopR * 0.8, trunkBottomR, trunkH, 8]} />
          <meshStandardMaterial color={entry.accentColor} roughness={0.92} />
        </mesh>
        <mesh position={[0, trunkH + canopyH * 0.42, 0]} castShadow receiveShadow>
          <coneGeometry args={[radiusM * 0.95, canopyH * 0.98, 10]} />
          <meshStandardMaterial color={foliageColor} roughness={0.88} />
        </mesh>
        <mesh position={[0, trunkH + canopyH * 0.18, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[radiusM * 0.72, radiusM * 0.88, canopyH * 0.4, 10]} />
          <meshStandardMaterial color={foliageColor} roughness={0.9} />
        </mesh>
      </group>
    );
  }

  if (entry.renderKind === 'tree_umbrella') {
    // Catalpa wide shade canopy
    return (
      <group>
        <mesh position={[0, trunkH * 0.5, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[trunkTopR, trunkBottomR, trunkH, 10]} />
          <meshStandardMaterial color={entry.accentColor} roughness={0.92} />
        </mesh>
        {isBareWinter ? (
          // Winter branch scaffold
          [0, 1.25, 2.5, 3.75, 5.0].map((a, idx) => (
            <mesh
              key={idx}
              position={[Math.cos(a) * radiusM * 0.36, trunkH + canopyH * 0.28, Math.sin(a) * radiusM * 0.36]}
              rotation={[Math.sin(a) * 0.65, 0, -Math.cos(a) * 0.65]}
              castShadow
            >
              <cylinderGeometry args={[trunkTopR * 0.35, trunkTopR * 0.6, radiusM * 0.8, 6]} />
              <meshStandardMaterial color={entry.accentColor} roughness={0.92} />
            </mesh>
          ))
        ) : (
          <group position={[0, canopyBaseY + canopyH * 0.48, 0]}>
            <mesh scale={[radiusM, canopyH * 0.44, radiusM]} castShadow receiveShadow>
              <dodecahedronGeometry args={[1, 1]} />
              <meshStandardMaterial color={foliageColor} roughness={0.86} />
            </mesh>
            {[0, 1.57, 3.14, 4.71].map((a, idx) => (
              <mesh
                key={idx}
                position={[Math.cos(a) * radiusM * 0.52, -canopyH * 0.06, Math.sin(a) * radiusM * 0.52]}
                scale={[radiusM * 0.62, canopyH * 0.32, radiusM * 0.62]}
                castShadow
                receiveShadow
              >
                <dodecahedronGeometry args={[1, 1]} />
                <meshStandardMaterial color={foliageColor} roughness={0.88} />
              </mesh>
            ))}
          </group>
        )}
      </group>
    );
  }

  if (entry.renderKind === 'tree_weeping') {
    // Weeping willow cascading dome
    return (
      <group>
        <mesh position={[0, trunkH * 0.5, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[trunkTopR, trunkBottomR * 1.15, trunkH, 10]} />
          <meshStandardMaterial color={entry.accentColor} roughness={0.92} />
        </mesh>
        {isBareWinter ? (
          [0, 1.05, 2.1, 3.15, 4.2, 5.25].map((a, idx) => (
            <mesh
              key={idx}
              position={[Math.cos(a) * radiusM * 0.4, trunkH + canopyH * 0.25, Math.sin(a) * radiusM * 0.4]}
              rotation={[Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55]}
              castShadow
            >
              <cylinderGeometry args={[trunkTopR * 0.28, trunkTopR * 0.52, radiusM * 0.78, 6]} />
              <meshStandardMaterial color={entry.accentColor} roughness={0.9} />
            </mesh>
          ))
        ) : (
          <group position={[0, canopyBaseY + canopyH * 0.44, 0]}>
            <mesh scale={[radiusM * 0.92, canopyH * 0.55, radiusM * 0.92]} castShadow receiveShadow>
              <dodecahedronGeometry args={[1, 1]} />
              <meshStandardMaterial color={foliageColor} roughness={0.86} />
            </mesh>
            {[0, 0.9, 1.8, 2.7, 3.6, 4.5, 5.4].map((a, idx) => (
              <mesh
                key={idx}
                position={[Math.cos(a) * radiusM * 0.66, -canopyH * 0.24, Math.sin(a) * radiusM * 0.66]}
                castShadow
                receiveShadow
              >
                <cylinderGeometry args={[radiusM * 0.16, radiusM * 0.24, canopyH * 0.68, 7]} />
                <meshStandardMaterial color={foliageColor} roughness={0.88} />
              </mesh>
            ))}
          </group>
        )}
      </group>
    );
  }

  // Default: tree_spreading (Olive, Fig, Crape Myrtle) & tree_round (Walnut, Cherry, Apple)
  const isSpreading = entry.renderKind === 'tree_spreading';
  const ySquash = isSpreading ? 0.52 : 0.64;

  return (
    <group>
      <mesh position={[0, trunkH * 0.5, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[trunkTopR, trunkBottomR, trunkH, 10]} />
        <meshStandardMaterial color={entry.accentColor} roughness={0.92} />
      </mesh>
      {isBareWinter ? (
        [0, 1.57, 3.14, 4.71].map((a, idx) => (
          <mesh
            key={idx}
            position={[Math.cos(a) * radiusM * 0.34, trunkH + canopyH * 0.24, Math.sin(a) * radiusM * 0.34]}
            rotation={[Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6]}
            castShadow
          >
            <cylinderGeometry args={[trunkTopR * 0.3, trunkTopR * 0.58, radiusM * 0.72, 6]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.92} />
          </mesh>
        ))
      ) : (
        <group position={[0, canopyBaseY + canopyH * 0.45, 0]}>
          <mesh scale={[radiusM * 0.88, canopyH * ySquash, radiusM * 0.88]} castShadow receiveShadow>
            <dodecahedronGeometry args={[1, 1]} />
            <meshStandardMaterial color={foliageColor} roughness={0.87} />
          </mesh>
          {[
            [0.44, -0.05, 0.25, 0.56],
            [-0.42, 0.04, 0.28, 0.54],
            [0.12, 0.08, -0.45, 0.58],
            [-0.28, -0.06, -0.36, 0.5],
          ].map(([ox, oy, oz, s], idx) => (
            <mesh
              key={idx}
              position={[ox * radiusM, oy * canopyH, oz * radiusM]}
              scale={[radiusM * s, canopyH * ySquash * 0.78, radiusM * s]}
              castShadow
              receiveShadow
            >
              <dodecahedronGeometry args={[1, 1]} />
              <meshStandardMaterial color={foliageColor} roughness={0.89} />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
}

interface GardenAssetMeshProps {
  entry: GardenCatalogItem;
  size: GardenGrowthResult;
  isWinter: boolean;
  nightFactor: number;
}

function GardenAssetMesh({ entry, size, isWinter, nightFactor }: GardenAssetMeshProps) {
  const { heightM, widthM, depthM, radiusM } = size;

  if (entry.renderKind.startsWith('tree_')) {
    return <TreeMesh entry={entry} size={size} isWinter={isWinter} />;
  }

  switch (entry.renderKind) {
    case 'hedge': {
      const color = isWinter ? entry.winterColor : entry.foliageColor;
      return (
        <group>
          <mesh position={[0, heightM * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[widthM, heightM, depthM]} />
            <meshStandardMaterial color={color} roughness={0.92} />
          </mesh>
          {[-0.36, 0, 0.36].map((t, idx) => (
            <mesh
              key={idx}
              position={[t * widthM, heightM * 0.82, 0]}
              scale={[widthM * 0.24, heightM * 0.24, depthM * 0.54]}
              castShadow
              receiveShadow
            >
              <dodecahedronGeometry args={[1, 1]} />
              <meshStandardMaterial color={idx === 1 ? entry.accentColor : color} roughness={0.9} />
            </mesh>
          ))}
        </group>
      );
    }

    case 'lavender_border': {
      const topColor = isWinter ? entry.winterColor : entry.foliageColor;
      return (
        <group>
          {[-0.35, -0.12, 0.12, 0.35].map((t, idx) => (
            <group key={idx} position={[t * widthM, 0, 0]}>
              <mesh
                position={[0, heightM * 0.36, 0]}
                scale={[depthM * 0.48, heightM * 0.42, depthM * 0.46]}
                castShadow
                receiveShadow
              >
                <dodecahedronGeometry args={[1, 1]} />
                <meshStandardMaterial color={entry.accentColor} roughness={0.92} />
              </mesh>
              <mesh
                position={[0, heightM * 0.72, 0]}
                scale={[depthM * 0.42, heightM * 0.34, depthM * 0.4]}
                castShadow
              >
                <dodecahedronGeometry args={[1, 0]} />
                <meshStandardMaterial color={topColor} roughness={0.86} />
              </mesh>
            </group>
          ))}
        </group>
      );
    }

    case 'shrub': {
      const color = isWinter ? entry.winterColor : entry.foliageColor;
      return (
        <mesh
          position={[0, heightM * 0.45, 0]}
          scale={[radiusM, heightM * 0.55, radiusM]}
          castShadow
          receiveShadow
        >
          <dodecahedronGeometry args={[1, 1]} />
          <meshStandardMaterial color={color} roughness={0.9} />
        </mesh>
      );
    }

    case 'potager_bed': {
      const wallT = 0.07;
      const bedH = heightM * 0.72;
      return (
        <group>
          {/* Cedar timber frame */}
          <mesh position={[0, bedH * 0.5, depthM / 2 - wallT / 2]} castShadow receiveShadow>
            <boxGeometry args={[widthM, bedH, wallT]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.88} />
          </mesh>
          <mesh position={[0, bedH * 0.5, -depthM / 2 + wallT / 2]} castShadow receiveShadow>
            <boxGeometry args={[widthM, bedH, wallT]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.88} />
          </mesh>
          <mesh position={[widthM / 2 - wallT / 2, bedH * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[wallT, bedH, depthM - wallT * 2]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.88} />
          </mesh>
          <mesh position={[-widthM / 2 + wallT / 2, bedH * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[wallT, bedH, depthM - wallT * 2]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.88} />
          </mesh>
          {/* Rich compost soil */}
          <mesh position={[0, bedH * 0.82, 0]} receiveShadow>
            <boxGeometry args={[widthM - wallT * 2, 0.08, depthM - wallT * 2]} />
            <meshStandardMaterial color="#4c3a2c" roughness={0.98} />
          </mesh>
          {/* Seasonal vegetable rows */}
          {!isWinter &&
            [-0.75, -0.25, 0.25, 0.75].map((rx, idx) => (
              <mesh
                key={idx}
                position={[rx * (widthM * 0.44), bedH + 0.12, 0]}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[0.24, 0.22, depthM * 0.72]} />
                <meshStandardMaterial color={entry.foliageColor} roughness={0.88} />
              </mesh>
            ))}
        </group>
      );
    }

    case 'compost_bin': {
      return (
        <group>
          <mesh position={[0, heightM * 0.46, 0]} castShadow receiveShadow>
            <boxGeometry args={[widthM, heightM * 0.92, depthM]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.92} />
          </mesh>
          <mesh position={[0, heightM * 0.95, 0]} castShadow receiveShadow>
            <boxGeometry args={[widthM * 1.04, 0.07, depthM * 1.04]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.9} />
          </mesh>
        </group>
      );
    }

    case 'pergola': {
      const postSize = 0.13;
      const beamH = 0.2;
      const hx = widthM / 2 - postSize / 2;
      const hz = depthM / 2 - postSize / 2;
      const louverCount = 10;
      return (
        <group>
          {/* 4 corner posts */}
          {[
            [-hx, -hz],
            [hx, -hz],
            [-hx, hz],
            [hx, hz],
          ].map(([px, pz], idx) => (
            <mesh key={idx} position={[px, heightM * 0.5, pz]} castShadow receiveShadow>
              <boxGeometry args={[postSize, heightM, postSize]} />
              <meshStandardMaterial color={entry.foliageColor} roughness={0.45} metalness={0.55} />
            </mesh>
          ))}
          {/* Perimeter beams */}
          <mesh position={[0, heightM - beamH * 0.5, hz]} castShadow receiveShadow>
            <boxGeometry args={[widthM, beamH, postSize]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.45} metalness={0.55} />
          </mesh>
          <mesh position={[0, heightM - beamH * 0.5, -hz]} castShadow receiveShadow>
            <boxGeometry args={[widthM, beamH, postSize]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.45} metalness={0.55} />
          </mesh>
          <mesh position={[hx, heightM - beamH * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[postSize, beamH, depthM]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.45} metalness={0.55} />
          </mesh>
          <mesh position={[-hx, heightM - beamH * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[postSize, beamH, depthM]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.45} metalness={0.55} />
          </mesh>
          {/* Bioclimatic roof louvers */}
          {Array.from({ length: louverCount }).map((_, idx) => {
            const xPos = -hx + ((idx + 0.5) / louverCount) * (widthM - postSize);
            return (
              <mesh
                key={idx}
                position={[xPos, heightM - 0.06, 0]}
                rotation={[0, 0, 0.25]}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[0.24, 0.04, depthM - postSize * 2]} />
                <meshStandardMaterial color={entry.accentColor} roughness={0.5} metalness={0.45} />
              </mesh>
            );
          })}
        </group>
      );
    }

    case 'garden_shed': {
      const wallH = heightM * 0.72;
      const roofH = heightM - wallH;
      return (
        <group>
          <mesh position={[0, wallH * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[widthM, wallH, depthM]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.88} />
          </mesh>
          {/* Double door accent on front (+Z) */}
          <mesh position={[0, wallH * 0.45, depthM / 2 + 0.015]} castShadow>
            <boxGeometry args={[widthM * 0.44, wallH * 0.82, 0.03]} />
            <meshStandardMaterial color="#876340" roughness={0.86} />
          </mesh>
          {/* Pitched roof */}
          <mesh position={[0, wallH + roofH * 0.5, 0]} rotation={[0, Math.PI / 4, 0]} castShadow receiveShadow>
            <coneGeometry args={[Math.hypot(widthM, depthM) * 0.54, roofH, 4]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.82} />
          </mesh>
        </group>
      );
    }

    case 'stepping_stones': {
      return (
        <group>
          {[-0.9, -0.3, 0.3, 0.9].map((ox, idx) => (
            <mesh
              key={idx}
              position={[ox * (widthM / 2.4), 0.04, (idx % 2 === 0 ? 1 : -1) * 0.06]}
              castShadow
              receiveShadow
            >
              <cylinderGeometry args={[0.24, 0.27, 0.08, 7]} />
              <meshStandardMaterial color={entry.foliageColor} roughness={0.94} />
            </mesh>
          ))}
        </group>
      );
    }

    case 'bollard_light': {
      const glow = nightFactor * 3.4;
      return (
        <group>
          <mesh position={[0, heightM * 0.38, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.055, 0.065, heightM * 0.76, 10]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.45} metalness={0.5} />
          </mesh>
          {/* Glowing diffuser lantern head */}
          <mesh position={[0, heightM * 0.84, 0]}>
            <cylinderGeometry args={[0.058, 0.058, heightM * 0.2, 10]} />
            <meshStandardMaterial
              color={nightFactor > 0.15 ? '#fff3cc' : '#d6d3cb'}
              emissive={entry.accentColor}
              emissiveIntensity={glow}
              roughness={0.3}
            />
          </mesh>
          {/* Top cap */}
          <mesh position={[0, heightM * 0.96, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.065, 0.04, 10]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.45} metalness={0.5} />
          </mesh>
          {nightFactor > 0.12 && (
            <pointLight
              position={[0, heightM * 0.88, 0]}
              color="#ffcf77"
              intensity={nightFactor * 4.5}
              distance={6.5}
              decay={2}
            />
          )}
        </group>
      );
    }

    case 'bistro_lights': {
      const halfSpan = widthM / 2;
      const bulbCount = 7;
      const glow = nightFactor * 3.8;
      return (
        <group>
          {/* Left & Right posts */}
          <mesh position={[-halfSpan, heightM * 0.5, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.045, 0.055, heightM, 8]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.55} metalness={0.4} />
          </mesh>
          <mesh position={[halfSpan, heightM * 0.5, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.045, 0.055, heightM, 8]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.55} metalness={0.4} />
          </mesh>
          {/* Top bar / cable approximation */}
          <mesh position={[0, heightM - 0.16, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.008, 0.008, widthM, 6]} />
            <meshStandardMaterial color="#1f2328" roughness={0.8} />
          </mesh>
          {/* Warm glowing bistro bulbs in a gentle catenary sag */}
          {Array.from({ length: bulbCount }).map((_, idx) => {
            const u = (idx + 1) / (bulbCount + 1); // 0..1
            const bx = -halfSpan + u * widthM;
            const sag = Math.sin(u * Math.PI) * 0.34;
            const by = heightM - 0.14 - sag;
            return (
              <mesh key={idx} position={[bx, by, 0]}>
                <sphereGeometry args={[0.045, 8, 8]} />
                <meshStandardMaterial
                  color={nightFactor > 0.15 ? '#fff4d4' : '#e7e2d5'}
                  emissive={entry.accentColor}
                  emissiveIntensity={glow}
                  roughness={0.25}
                />
              </mesh>
            );
          })}
          {nightFactor > 0.12 && (
            <>
              <pointLight
                position={[-halfSpan * 0.45, heightM - 0.4, 0]}
                color="#ffd27d"
                intensity={nightFactor * 6.5}
                distance={9}
                decay={2}
              />
              <pointLight
                position={[halfSpan * 0.45, heightM - 0.4, 0]}
                color="#ffd27d"
                intensity={nightFactor * 6.5}
                distance={9}
                decay={2}
              />
            </>
          )}
        </group>
      );
    }

    case 'fire_pit': {
      const glow = nightFactor * 3.0;
      return (
        <group>
          {/* Gravel gathering pad */}
          <mesh position={[0, 0.025, 0]} receiveShadow>
            <cylinderGeometry args={[radiusM, radiusM * 1.04, 0.05, 24]} />
            <meshStandardMaterial color="#c9bfa9" roughness={0.96} />
          </mesh>
          {/* Corten steel fire bowl */}
          <mesh position={[0, 0.28, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.48, 0.28, 0.34, 16]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.78} metalness={0.35} />
          </mesh>
          {/* Glowing ember bed */}
          <mesh position={[0, 0.44, 0]}>
            <cylinderGeometry args={[0.38, 0.34, 0.08, 12]} />
            <meshStandardMaterial
              color={nightFactor > 0.15 ? '#ff9d42' : '#4a3a30'}
              emissive={entry.accentColor}
              emissiveIntensity={glow}
              roughness={0.65}
            />
          </mesh>
          {nightFactor > 0.12 && (
            <pointLight
              position={[0, 0.65, 0]}
              color="#ff8d3b"
              intensity={nightFactor * 7.5}
              distance={9}
              decay={2}
            />
          )}
        </group>
      );
    }

    case 'rainwater_tank': {
      return (
        <group>
          <mesh position={[0, heightM * 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[widthM, heightM, depthM]} />
            <meshStandardMaterial color={entry.foliageColor} roughness={0.62} />
          </mesh>
          {/* Top lid */}
          <mesh position={[0, heightM + 0.02, 0]} castShadow>
            <cylinderGeometry args={[0.18, 0.18, 0.05, 12]} />
            <meshStandardMaterial color={entry.accentColor} roughness={0.6} />
          </mesh>
          {/* Brass tap */}
          <mesh position={[0, heightM * 0.24, depthM / 2 + 0.05]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.022, 0.022, 0.1, 8]} />
            <meshStandardMaterial color="#c59b43" roughness={0.35} metalness={0.8} />
          </mesh>
        </group>
      );
    }

    default:
      return (
        <mesh position={[0, heightM * 0.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[widthM, heightM, depthM]} />
          <meshStandardMaterial color={entry.foliageColor} roughness={0.85} />
        </mesh>
      );
  }
}

export interface GardenLayer3DProps {
  items: GardenItem[];
  catalog: GardenCatalogItem[];
  terrain: TerrainData;
  simYears: number;
  isWinter: boolean;
  sunAltitudeDeg: number;
  editableHouseId: number | null;
  selectedGardenItemId: number | null;
  onSelectGardenItem: (item: GardenItem | null) => void;
  onPreviewGardenMove: (id: number, x: number, z: number) => void;
  onCommitGardenMove: (item: GardenItem, x: number, z: number) => void;
  onDragActiveChange: (dragging: boolean) => void;
}

export function GardenLayer3D({
  items,
  catalog,
  terrain,
  simYears,
  isWinter,
  sunAltitudeDeg,
  editableHouseId,
  selectedGardenItemId,
  onSelectGardenItem,
  onPreviewGardenMove,
  onCommitGardenMove,
  onDragActiveChange,
}: GardenLayer3DProps) {
  const { camera, gl } = useThree();
  const catalogMap = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  const nightFactor = computeNightFactor(sunAltitudeDeg);

  const dragStateRef = useRef<{
    item: GardenItem;
    plane: THREE.Plane;
    offsetX: number;
    offsetZ: number;
    lastX: number;
    lastZ: number;
    moved: boolean;
  } | null>(null);
  const raycasterRef = useRef(new THREE.Raycaster());
  const hitVecRef = useRef(new THREE.Vector3());

  useEffect(() => {
    const dom = gl.domElement;

    const getWorldPointOnPlane = (clientX: number, clientY: number, plane: THREE.Plane) => {
      const rect = dom.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      raycasterRef.current.setFromCamera(ndc, camera);
      const hit = raycasterRef.current.ray.intersectPlane(plane, hitVecRef.current);
      return hit ? hit.clone() : null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const pt = getWorldPointOnPlane(e.clientX, e.clientY, drag.plane);
      if (!pt) return;
      const nextX = Math.max(-140, Math.min(140, Math.round((pt.x + drag.offsetX) * 20) / 20));
      const nextZ = Math.max(-140, Math.min(140, Math.round((pt.z + drag.offsetZ) * 20) / 20));
      if (Math.hypot(nextX - drag.lastX, nextZ - drag.lastZ) > 0.01) {
        drag.moved = true;
        drag.lastX = nextX;
        drag.lastZ = nextZ;
        onPreviewGardenMove(drag.item.id, nextX, nextZ);
      }
    };

    const onPointerUp = () => {
      const drag = dragStateRef.current;
      if (!drag) return;
      dragStateRef.current = null;
      onDragActiveChange(false);
      if (drag.moved) {
        onCommitGardenMove(drag.item, drag.lastX, drag.lastZ);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [camera, gl, onCommitGardenMove, onDragActiveChange, onPreviewGardenMove]);

  if (items.length === 0) return null;

  return (
    <group name="garden-layer-3d">
      {items.map((item) => {
        const entry = catalogMap.get(item.catalogId);
        if (!entry) return null;
        const size = computeGardenGrowth(entry, simYears, item.plantedYearOffset, item.scale);
        const terrainY = sampleTerrainHeight(terrain, item.x, item.z);
        const isSelected = selectedGardenItemId === item.id;
        const canEdit = editableHouseId !== null && editableHouseId === item.homeId;
        const ringRadius = Math.max(0.55, Math.max(size.radiusM, Math.max(size.widthM, size.depthM) * 0.55));

        const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          onSelectGardenItem(item);
          if (!canEdit) return;
          const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -terrainY);
          const hit = e.point;
          dragStateRef.current = {
            item,
            plane,
            offsetX: item.x - hit.x,
            offsetZ: item.z - hit.z,
            lastX: item.x,
            lastZ: item.z,
            moved: false,
          };
          onDragActiveChange(true);
        };

        return (
          <group
            key={item.id}
            position={[item.x, terrainY, item.z]}
            rotation={[0, item.rotationY, 0]}
            onPointerDown={handlePointerDown}
            onClick={(e) => {
              e.stopPropagation();
              onSelectGardenItem(item);
            }}
          >
            <GardenAssetMesh
              entry={entry}
              size={size}
              isWinter={isWinter}
              nightFactor={nightFactor}
            />

            {isSelected && (
              <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[ringRadius * 0.92, ringRadius * 1.06, 32]} />
                <meshBasicMaterial
                  color={canEdit ? '#10b981' : '#f59e0b'}
                  side={THREE.DoubleSide}
                  transparent
                  opacity={0.85}
                />
              </mesh>
            )}
          </group>
        );
      })}
    </group>
  );
}
