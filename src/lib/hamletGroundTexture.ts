import * as THREE from 'three';
import type {
  HedgerowItem,
  LandCoverField,
  NeighborBuilding,
  Parcel,
  RoadSegment,
  TerrainData,
  WaterBody,
  WoodlandZone,
} from '../types';

export interface HamletGroundInput {
  terrain: TerrainData;
  fields: LandCoverField[];
  woodlands: WoodlandZone[];
  hedgerows: HedgerowItem[];
  roads: RoadSegment[];
  water: WaterBody[];
  neighbors: NeighborBuilding[];
  parcels: Parcel[];
  isWinter: boolean;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function shiftHexRgb(hex: string, dr: number, dg: number, db: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = clampByte(((n >> 16) & 255) + dr);
  const g = clampByte(((n >> 8) & 255) + dg);
  const b = clampByte((n & 255) + db);
  return `rgb(${r},${g},${b})`;
}

import { getPerfProfile } from './perfProfile';

const groundTexCache = new Map<string, THREE.CanvasTexture>();

/**
 * Generates a procedural land-cover ground texture (1024x1024 on mobile, 2048x2048 on desktop)
 * directly from real IGN GIS layers (RPG crop fields, BD TOPO woodlands,
 * hedgerows, asphalt/gravel roads, farm ponds, and hamlet yards), with enriched
 * field/meadow/road contrast and a gentle radial edge blend toward the horizon.
 */
export function createHamletGroundTexture(input: HamletGroundInput): THREE.CanvasTexture {
  const { terrain, fields, woodlands, hedgerows, roads, water, neighbors, parcels, isWinter } = input;
  const size = getPerfProfile().groundTextureSize;
  const cacheKey = `${terrain.minX}:${terrain.maxX}:${terrain.minZ}:${terrain.maxZ}:${size}:${isWinter ? 1 : 0}`;
  const cached = groundTexCache.get(cacheKey);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const spanX = terrain.maxX - terrain.minX;
  const spanZ = terrain.maxZ - terrain.minZ;
  const pxPerM = size / Math.max(spanX, spanZ);

  const toPx = (x: number, z: number): [number, number] => [
    ((x - terrain.minX) / spanX) * size,
    ((z - terrain.minZ) / spanZ) * size,
  ];

  const tracePoly = (pts: [number, number][]) => {
    if (pts.length < 3) return;
    const [x0, y0] = toPx(pts[0][0], pts[0][1]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    for (let i = 1; i < pts.length; i++) {
      const [xi, yi] = toPx(pts[i][0], pts[i][1]);
      ctx.lineTo(xi, yi);
    }
    ctx.closePath();
  };

  // 1. Base Charente rural countryside pasture with rich organic meadow tonal variation
  ctx.fillStyle = isWinter ? '#787e57' : '#749050';
  ctx.fillRect(0, 0, size, size);

  const rand = mulberry32(45316261);
  // Broad rolling countryside swales (sunlit dry meadow ridges vs damper valley greens)
  for (let i = 0; i < 480; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const r = 28 + rand() * 110;
    const roll = rand();
    const grad = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    if (roll < 0.42) {
      grad.addColorStop(0, isWinter ? 'rgba(92,98,64,0.16)' : 'rgba(78,112,50,0.16)');
    } else if (roll < 0.78) {
      grad.addColorStop(0, isWinter ? 'rgba(134,132,88,0.14)' : 'rgba(142,150,82,0.14)');
    } else {
      grad.addColorStop(0, isWinter ? 'rgba(116,104,76,0.13)' : 'rgba(112,138,66,0.13)');
    }
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Real IGN RPG agricultural fields with varied Charente patchwork, mottling & crisp furrows
  const fieldPalette = (cat: LandCoverField['category'], seedRand: () => number) => {
    const shift = (seedRand() - 0.5) * 22;
    const warm = (seedRand() - 0.5) * 14;
    if (isWinter) {
      switch (cat) {
        case 'wheat':
          return {
            fill: shiftHexRgb('#9f8b6a', shift + warm, shift * 0.9, shift * 0.75),
            groove: 'rgba(66,52,34,0.22)',
            ridge: 'rgba(210,192,156,0.10)',
            tram: 'rgba(54,42,28,0.24)',
          };
        case 'arable':
          return {
            fill: shiftHexRgb('#866f53', shift + warm * 0.8, shift * 0.85, shift * 0.7),
            groove: 'rgba(48,36,22,0.25)',
            ridge: 'rgba(182,160,128,0.10)',
            tram: 'rgba(40,28,18,0.26)',
          };
        case 'alfalfa':
          return {
            fill: shiftHexRgb('#647647', shift * 0.7, shift, shift * 0.6),
            groove: 'rgba(42,58,28,0.16)',
            ridge: 'rgba(148,166,108,0.09)',
            tram: 'rgba(46,56,32,0.18)',
          };
        case 'fallow':
          return {
            fill: shiftHexRgb('#8a865e', shift + warm * 0.5, shift * 0.9, shift * 0.7),
            groove: 'rgba(68,64,42,0.14)',
            ridge: 'rgba(186,180,136,0.08)',
            tram: 'rgba(66,60,40,0.16)',
          };
        default:
          return {
            fill: shiftHexRgb('#71804f', shift * 0.8, shift, shift * 0.6),
            groove: 'rgba(48,60,32,0.13)',
            ridge: 'rgba(154,168,112,0.08)',
            tram: 'rgba(52,62,36,0.14)',
          };
      }
    }
    switch (cat) {
      case 'wheat':
        return {
          fill: shiftHexRgb('#c6ad70', shift + warm, shift * 0.9, shift * 0.65),
          groove: 'rgba(128,98,46,0.23)',
          ridge: 'rgba(246,232,182,0.14)',
          tram: 'rgba(112,84,38,0.26)',
        };
      case 'arable':
        return {
          fill: shiftHexRgb('#6c8d40', shift * 0.8 + warm * 0.5, shift, shift * 0.6),
          groove: 'rgba(38,60,18,0.23)',
          ridge: 'rgba(164,196,104,0.11)',
          tram: 'rgba(46,64,24,0.24)',
        };
      case 'alfalfa':
        return {
          fill: shiftHexRgb('#5c8941', shift * 0.7, shift, shift * 0.6),
          groove: 'rgba(34,64,20,0.17)',
          ridge: 'rgba(148,190,104,0.11)',
          tram: 'rgba(38,62,24,0.18)',
        };
      case 'fallow':
        return {
          fill: shiftHexRgb('#9c9d62', shift + warm * 0.6, shift * 0.9, shift * 0.65),
          groove: 'rgba(72,74,40,0.15)',
          ridge: 'rgba(206,204,142,0.10)',
          tram: 'rgba(70,68,42,0.16)',
        };
      default:
        return {
          fill: shiftHexRgb('#6e9347', shift * 0.8, shift, shift * 0.6),
          groove: 'rgba(42,68,24,0.14)',
          ridge: 'rgba(162,196,108,0.10)',
          tram: 'rgba(48,70,28,0.14)',
        };
    }
  };

  fields.forEach((f, idx) => {
    if (f.points.length < 3) return;
    const fRand = mulberry32(91043 + idx * 7919);
    const pal = fieldPalette(f.category, fRand);
    ctx.save();
    tracePoly(f.points);
    ctx.fillStyle = pal.fill;
    ctx.fill();
    ctx.clip();

    // Compute field pixel bounding box
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, z] of f.points) {
      const [px, py] = toPx(x, z);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }

    // Subtle intra-field organic moisture / soil richness mottling
    const patchCount = 5 + Math.floor(fRand() * 6);
    const bw = Math.max(20, maxX - minX);
    const bh = Math.max(20, maxY - minY);
    for (let p = 0; p < patchCount; p++) {
      const px = minX + fRand() * bw;
      const py = minY + fRand() * bh;
      const pr = 18 + fRand() * Math.min(95, Math.max(bw, bh) * 0.45);
      const dark = fRand() > 0.48;
      const g = ctx.createRadialGradient(px, py, 2, px, py, pr);
      g.addColorStop(0, dark ? 'rgba(54,50,28,0.11)' : 'rgba(242,238,200,0.10)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
    }

    // Directional crop / plow furrows (alternating shaded groove + sunlit ridge + spaced tractor tramlines)
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const diag = Math.hypot(maxX - minX, maxY - minY) * 0.65;
    const rad = (f.furrowAngleDeg * Math.PI) / 180;
    ctx.translate(cx, cy);
    ctx.rotate(rad);

    const furrowWidth = Math.max(1, pxPerM * 0.62);
    const spacing = Math.max(2.6, pxPerM * 2.15);
    let lineIdx = 0;
    for (let y = -diag; y <= diag; y += spacing) {
      const isTram = lineIdx % 8 === 0;
      ctx.strokeStyle = isTram ? pal.tram : pal.groove;
      ctx.lineWidth = isTram ? furrowWidth * 1.45 : furrowWidth;
      ctx.beginPath();
      ctx.moveTo(-diag, y);
      ctx.lineTo(diag, y);
      ctx.stroke();

      // Subtle sunlit crop ridge alongside groove for crisp aerial depth
      if (!isTram) {
        ctx.strokeStyle = pal.ridge;
        ctx.lineWidth = Math.max(0.8, furrowWidth * 0.7);
        ctx.beginPath();
        ctx.moveTo(-diag, y + spacing * 0.44);
        ctx.lineTo(diag, y + spacing * 0.44);
        ctx.stroke();
      }
      lineIdx++;
    }
    ctx.restore();

    // Soft field headland border & grassy margin
    tracePoly(f.points);
    ctx.strokeStyle = isWinter ? 'rgba(72,66,46,0.34)' : 'rgba(58,78,36,0.30)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  });

  // 3. Own parcels (Houses 9 & 11) tended Charente garden lawn with subtle mowing stripes
  for (let pIdx = 0; pIdx < parcels.length; pIdx++) {
    const p = parcels[pIdx];
    if (p.points.length < 3) continue;
    ctx.save();
    tracePoly(p.points);
    ctx.fillStyle = isWinter ? '#72804c' : '#6f9747';
    ctx.fill();
    ctx.clip();

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, z] of p.points) {
      const [px, py] = toPx(x, z);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const diag = Math.hypot(maxX - minX, maxY - minY) * 0.7;
    ctx.translate(cx, cy);
    ctx.rotate(pIdx % 2 === 0 ? 0.48 : -0.22);
    const band = Math.max(3.5, pxPerM * 2.4);
    for (let y = -diag, k = 0; y <= diag; y += band, k++) {
      ctx.fillStyle =
        k % 2 === 0
          ? isWinter
            ? 'rgba(138,148,96,0.08)'
            : 'rgba(156,198,96,0.10)'
          : isWinter
            ? 'rgba(66,76,42,0.07)'
            : 'rgba(52,86,32,0.08)';
      ctx.fillRect(-diag, y, diag * 2, band);
    }
    ctx.restore();
  }

  // 4. Woodland & forest floor under 3D trees (soft outer undergrowth margin + shaded dappled floor)
  for (const w of woodlands) {
    if (w.points.length < 3) continue;
    tracePoly(w.points);
    ctx.strokeStyle = isWinter ? 'rgba(72,68,48,0.34)' : 'rgba(52,78,36,0.36)';
    ctx.lineWidth = Math.max(4, pxPerM * 3.2);
    ctx.lineJoin = 'round';
    ctx.stroke();

    if (w.canopyType === 'evergreen') {
      ctx.fillStyle = isWinter ? '#3e4c33' : '#36502e';
    } else if (w.canopyType === 'shrub') {
      ctx.fillStyle = isWinter ? '#615f44' : '#58703c';
    } else {
      ctx.fillStyle = isWinter ? '#56503c' : '#436233';
    }
    ctx.fill();
  }

  // 5. Hedgerow shadow strips on ground (soft outer penumbra + crisp grounded core)
  for (const h of hedgerows) {
    if (h.points.length < 2) continue;
    ctx.beginPath();
    const [x0, y0] = toPx(h.points[0][0], h.points[0][1]);
    ctx.moveTo(x0, y0);
    for (let i = 1; i < h.points.length; i++) {
      const [xi, yi] = toPx(h.points[i][0], h.points[i][1]);
      ctx.lineTo(xi, yi);
    }
    if (h.closed) ctx.closePath();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isWinter ? 'rgba(54,50,36,0.28)' : 'rgba(38,62,28,0.32)';
    ctx.lineWidth = Math.max(4, h.widthM * pxPerM * 1.65);
    ctx.stroke();
    ctx.strokeStyle = isWinter ? 'rgba(56,52,38,0.58)' : 'rgba(38,64,28,0.62)';
    ctx.lineWidth = Math.max(2, h.widthM * pxPerM * 0.95);
    ctx.stroke();
  }

  // 6. Subtle limestone courtyard aprons around hamlet buildings (organic warm calcaire patina)
  for (let i = 0; i < neighbors.length; i++) {
    const n = neighbors[i];
    const [px, py] = toPx(n.x, n.z);
    const r = Math.max(n.widthM, n.depthM) * (0.58 + (i % 3) * 0.06) * pxPerM;
    const grad = ctx.createRadialGradient(px, py, r * 0.28, px, py, r);
    grad.addColorStop(0, isWinter ? 'rgba(190,180,158,0.68)' : 'rgba(210,201,180,0.66)');
    grad.addColorStop(0.65, isWinter ? 'rgba(178,168,146,0.28)' : 'rgba(196,188,168,0.28)');
    grad.addColorStop(1, 'rgba(196,188,168,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. Real IGN BD TOPO roads, tracks, and driveways with crisp multi-layer verges & wearing courses
  const drawRoadPass = (
    surface: RoadSegment['surface'],
    color: string,
    widthScale: number,
    dash?: number[]
  ) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    for (const r of roads) {
      if (r.surface !== surface || r.points.length < 2) continue;
      ctx.beginPath();
      const [x0, y0] = toPx(r.points[0][0], r.points[0][1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < r.points.length; i++) {
        const [xi, yi] = toPx(r.points[i][0], r.points[i][1]);
        ctx.lineTo(xi, yi);
      }
      ctx.lineWidth = Math.max(1.5, r.widthM * pxPerM * widthScale);
      ctx.stroke();
    }
    ctx.restore();
  };

  // Unpaved agricultural tracks (soft verge + warm earth ruts + faint grassy median strip)
  drawRoadPass('track', isWinter ? 'rgba(128,118,90,0.55)' : 'rgba(138,136,92,0.52)', 1.38);
  drawRoadPass('track', isWinter ? '#907f62' : '#9c8a6c', 1.0);
  drawRoadPass('track', isWinter ? 'rgba(116,120,76,0.55)' : 'rgba(118,142,76,0.55)', 0.34);

  // Limestone gravel lanes & rural driveways (soft dusty verge + compacted calcaire + bright wheel crown)
  drawRoadPass('gravel', isWinter ? 'rgba(146,140,118,0.58)' : 'rgba(156,154,124,0.54)', 1.48);
  drawRoadPass('gravel', '#b5aa93', 1.12);
  drawRoadPass('gravel', '#d8d0bc', 0.86);
  drawRoadPass('gravel', 'rgba(236,230,214,0.45)', 0.42);

  // Rural Charente asphalt roads (soft grassy/gravel shoulder + dark bitumen edges + sun-worn tarmac crown)
  drawRoadPass('asphalt', isWinter ? 'rgba(132,128,108,0.68)' : 'rgba(142,140,114,0.62)', 1.52);
  drawRoadPass('asphalt', '#4f545a', 1.06);
  drawRoadPass('asphalt', '#686d73', 0.84);
  drawRoadPass('asphalt', 'rgba(148,152,156,0.28)', 0.32);

  // 8. Water bodies (farm ponds with darker deep center & soft reed-bank rim)
  for (const wb of water) {
    if (wb.points.length < 3) continue;
    tracePoly(wb.points);
    ctx.fillStyle = '#4c6d68';
    ctx.fill();
    ctx.strokeStyle = isWinter ? '#666f4c' : '#5e7949';
    ctx.lineWidth = 3.0;
    ctx.stroke();
  }

  // 9. Fine organic micro-grain noise so close-up views feel tactile, not plastic
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2.4;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.036)' : 'rgba(0,0,0,0.044)';
    ctx.fillRect(x, y, s, s);
  }

  // 10. Soft outer 550m terrain edge transition: gentle radial ground-tone blend toward the horizon
  // Keeps the central ~360m hamlet core 100% crisp while dissolving outer square edges into mist/pasture.
  const half = size / 2;
  const horizonRgb = isWinter ? '144,151,132' : '158,176,144';
  const edgeGrad = ctx.createRadialGradient(half, half, size * 0.33, half, half, size * 0.54);
  edgeGrad.addColorStop(0.0, `rgba(${horizonRgb},0)`);
  edgeGrad.addColorStop(0.35, `rgba(${horizonRgb},0.08)`);
  edgeGrad.addColorStop(0.65, `rgba(${horizonRgb},0.32)`);
  edgeGrad.addColorStop(0.86, `rgba(${horizonRgb},0.68)`);
  edgeGrad.addColorStop(1.0, `rgba(${horizonRgb},0.90)`);
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = getPerfProfile().anisotropy;
  tex.needsUpdate = true;
  groundTexCache.set(cacheKey, tex);
  return tex;
}
