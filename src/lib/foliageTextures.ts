import * as THREE from 'three';

export interface SiteMaterialMaps {
  map: THREE.CanvasTexture;
  bumpMap?: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
  bumpScale?: number;
  roughness?: number;
  metalness?: number;
}

export interface SiteTextureLibrary {
  gravel: SiteMaterialMaps;
  calcaire: SiteMaterialMaps;
  bark: SiteMaterialMaps;
  foliageLeaf: SiteMaterialMaps;
  hedgeFoliage: SiteMaterialMaps;
  mobileHomeSiding: SiteMaterialMaps;
  vergeAlpha: THREE.CanvasTexture;
}

/** Deterministic Mulberry32 PRNG for reproducible procedural textures. */
function mulberry32(seed: number): () => number {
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

function makeCanvas(width: number, height = width): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

import { getPerfProfile } from './perfProfile';

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
  wrapS: THREE.Wrapping = THREE.RepeatWrapping,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  const perf = getPerfProfile();
  let finalCanvas = canvas;
  if (perf.proceduralTextureSize < canvas.width && canvas.width === canvas.height) {
    const target = perf.proceduralTextureSize;
    const small = document.createElement('canvas');
    small.width = target;
    small.height = target;
    const sctx = small.getContext('2d');
    if (sctx) {
      sctx.drawImage(canvas, 0, 0, target, target);
      finalCanvas = small;
    }
  }
  const tex = new THREE.CanvasTexture(finalCanvas);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(4, perf.anisotropy);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/** Returns wrap offsets needed so shapes near tile borders tile seamlessly. */
function wrapOffsets(coord: number, size: number, margin: number): number[] {
  const out = [0];
  if (coord < margin) out.push(size);
  else if (coord > size - margin) out.push(-size);
  return out;
}

/** Draws an irregular angular crushed-stone polygon centered at (0,0). */
function traceAngularStone(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  sides: number,
  rand: () => number
) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const radScale = 0.78 + rand() * 0.32;
    const px = Math.cos(a) * rx * radScale;
    const py = Math.sin(a) * ry * radScale;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Stabilized light-gravel texture (House 9 driveway & mobile home pad).
 * Warm Charente beige/buff crushed aggregate with sandy binder, subtle shadow
 * rims, and a compact roughness map for natural stone vs dust contrast.
 */
function createGravelMaps(): SiteMaterialMaps {
  const S = 512;
  const RS = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(RS);
  const rand = mulberry32(3109);

  // Warm compacted sandy binder base
  col.fillStyle = '#c5ba9f';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(112,112,112)';
  bmp.fillRect(0, 0, S, S);
  rgh.fillStyle = 'rgb(246,246,246)'; // matte dusty fines (~0.96 roughness)
  rgh.fillRect(0, 0, RS, RS);

  // Seamless broad compaction & moisture variation patches
  for (let i = 0; i < 56; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const rad = 22 + rand() * 58;
    const dark = rand() > 0.48;
    const oxs = wrapOffsets(x, S, rad);
    const oys = wrapOffsets(y, S, rad);
    for (const ox of oxs) {
      for (const oy of oys) {
        const g = col.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, rad);
        g.addColorStop(0, dark ? 'rgba(146,134,112,0.17)' : 'rgba(235,228,212,0.17)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        col.fillStyle = g;
        col.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  }

  // Fine sandy binder micro-speckle
  for (let i = 0; i < 2200; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const sz = 1 + rand() * 1.6;
    col.fillStyle = rand() > 0.5 ? 'rgba(242,235,218,0.22)' : 'rgba(116,104,86,0.20)';
    col.fillRect(x, y, sz, sz);
  }

  // Multi-tone crushed gravel pebbles (medium + coarse angular aggregate)
  const tones: [number, number, number][] = [
    [219, 210, 191],
    [199, 188, 167],
    [180, 168, 148],
    [231, 224, 207],
    [159, 148, 131],
    [209, 194, 169],
    [190, 178, 158],
  ];

  for (let i = 0; i < 2900; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const coarse = rand() < 0.28;
    const rx = coarse ? 2.6 + rand() * 3.4 : 1.2 + rand() * 2.2;
    const ry = rx * (0.62 + rand() * 0.34);
    const rot = rand() * Math.PI;
    const base = tones[Math.floor(rand() * tones.length)];
    const jitter = (rand() - 0.5) * 20;
    const r = clampByte(base[0] + jitter);
    const g = clampByte(base[1] + jitter);
    const b = clampByte(base[2] + jitter);
    const bVal = clampByte(148 + rand() * 98);
    // Occasional slightly smoother flint/quartz stone face catches soft sunlight
    const rVal = clampByte(coarse && rand() < 0.35 ? 196 + rand() * 28 : 226 + rand() * 24);
    const sides = coarse ? 5 + Math.floor(rand() * 2) : 0;

    const oxs = wrapOffsets(x, S, rx + 3);
    const oys = wrapOffsets(y, S, rx + 3);
    for (const ox of oxs) {
      for (const oy of oys) {
        col.save();
        col.translate(x + ox, y + oy);
        col.rotate(rot);
        // Subtle contact shadow under larger pebbles
        if (coarse) {
          col.fillStyle = 'rgba(84,74,58,0.28)';
          col.beginPath();
          col.ellipse(0.9, 1.0, rx * 1.04, ry * 1.04, 0, 0, Math.PI * 2);
          col.fill();
        }
        col.fillStyle = `rgb(${r},${g},${b})`;
        if (sides > 0) {
          traceAngularStone(col, rx, ry, sides, rand);
        } else {
          col.beginPath();
          col.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        }
        col.fill();
        col.restore();

        bmp.save();
        bmp.translate(x + ox, y + oy);
        bmp.rotate(rot);
        bmp.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        bmp.beginPath();
        bmp.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        bmp.fill();
        bmp.restore();

        if (coarse) {
          rgh.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
          rgh.beginPath();
          rgh.arc((x + ox) * (RS / S), (y + oy) * (RS / S), Math.max(1, rx * (RS / S)), 0, Math.PI * 2);
          rgh.fill();
        }
      }
    }
  }

  return {
    map: finalizeTexture(colC, 1, 1, true),
    bumpMap: finalizeTexture(bmpC, 1, 1, false),
    roughnessMap: finalizeTexture(rghC, 1, 1, false),
    bumpScale: 0.042,
    roughness: 1.0,
    metalness: 0.0,
  };
}

/**
 * Pale Charentais limestone (`calcaire` concassé) for House 11 driveway & turnaround.
 * Seamlessly tiled creamy chalky aggregate with angular crushed limestone chips
 * and subtle warm ochre mineral flecks.
 */
function createCalcaireMaps(): SiteMaterialMaps {
  const S = 512;
  const RS = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(RS);
  const rand = mulberry32(1142);

  // Bright Charente white crushed-limestone (calcaire concassé) base
  col.fillStyle = '#f2f0ea';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(122,122,122)';
  bmp.fillRect(0, 0, S, S);
  rgh.fillStyle = 'rgb(236,236,236)';
  rgh.fillRect(0, 0, RS, RS);

  // Seamless rolled compaction mottling
  for (let i = 0; i < 48; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const rad = 26 + rand() * 64;
    const light = rand() > 0.4;
    const oxs = wrapOffsets(x, S, rad);
    const oys = wrapOffsets(y, S, rad);
    for (const ox of oxs) {
      for (const oy of oys) {
        const g = col.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, rad);
        g.addColorStop(0, light ? 'rgba(255,255,252,0.32)' : 'rgba(220,216,206,0.16)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        col.fillStyle = g;
        col.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  }

  // Fine chalky white limestone powder speckle
  for (let i = 0; i < 2000; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const sz = 1 + rand() * 1.5;
    col.fillStyle = rand() > 0.35 ? 'rgba(255,255,252,0.32)' : 'rgba(196,192,182,0.16)';
    col.fillRect(x, y, sz, sz);
  }

  const chips: [number, number, number][] = [
    [253, 251, 247],
    [246, 243, 236],
    [237, 233, 224],
    [255, 255, 252],
    [226, 222, 212],
    [244, 239, 226], // subtle pale warm-limestone fleck
  ];

  for (let i = 0; i < 2700; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const coarse = rand() < 0.30;
    const rx = coarse ? 2.4 + rand() * 3.1 : 1.1 + rand() * 2.1;
    const ry = rx * (0.58 + rand() * 0.36);
    const rot = rand() * Math.PI;
    const base = chips[Math.floor(rand() * chips.length)];
    const j = (rand() - 0.5) * 16;
    const r = clampByte(base[0] + j);
    const g = clampByte(base[1] + j);
    const b = clampByte(base[2] + j);
    const bVal = clampByte(144 + rand() * 98);
    const rVal = clampByte(coarse && rand() < 0.38 ? 194 + rand() * 26 : 224 + rand() * 22);
    const sides = coarse ? 4 + Math.floor(rand() * 2) : 0;

    const oxs = wrapOffsets(x, S, rx + 3);
    const oys = wrapOffsets(y, S, rx + 3);
    for (const ox of oxs) {
      for (const oy of oys) {
        col.save();
        col.translate(x + ox, y + oy);
        col.rotate(rot);
        if (coarse) {
          col.fillStyle = 'rgba(112,104,88,0.22)';
          col.beginPath();
          col.ellipse(0.8, 0.9, rx * 1.03, ry * 1.03, 0, 0, Math.PI * 2);
          col.fill();
        }
        col.fillStyle = `rgb(${r},${g},${b})`;
        if (sides > 0) {
          traceAngularStone(col, rx, ry, sides, rand);
        } else {
          col.beginPath();
          col.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        }
        col.fill();
        col.restore();

        bmp.save();
        bmp.translate(x + ox, y + oy);
        bmp.rotate(rot);
        bmp.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        bmp.beginPath();
        bmp.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        bmp.fill();
        bmp.restore();

        if (coarse) {
          rgh.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
          rgh.beginPath();
          rgh.arc((x + ox) * (RS / S), (y + oy) * (RS / S), Math.max(1, rx * (RS / S)), 0, Math.PI * 2);
          rgh.fill();
        }
      }
    }
  }

  return {
    map: finalizeTexture(colC, 1, 1, true),
    bumpMap: finalizeTexture(bmpC, 1, 1, false),
    roughnessMap: finalizeTexture(rghC, 1, 1, false),
    bumpScale: 0.036,
    roughness: 1.0,
    metalness: 0.0,
  };
}

/**
 * Compact 128x256 organic pebbled alpha mask for soft feathered driveway verges.
 * U = 0 (inner gravel edge, opaque white) -> U = 1 (outer lawn blend, transparent black).
 * Seamlessly wraps along V so long curved ribbons never show a seam.
 */
function createDrivewayVergeAlphaMap(): THREE.CanvasTexture {
  const W = 128;
  const H = 256;
  const [c, ctx] = makeCanvas(W, H);
  const rand = mulberry32(9917);

  // Smooth base horizontal alpha ramp (solid at u=0, feathered smoothly to 0 by u=0.92)
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0.0, 'rgb(255,255,255)');
  grad.addColorStop(0.16, 'rgb(244,244,244)');
  grad.addColorStop(0.45, 'rgb(148,148,148)');
  grad.addColorStop(0.76, 'rgb(44,44,44)');
  grad.addColorStop(0.95, 'rgb(0,0,0)');
  grad.addColorStop(1.0, 'rgb(0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Irregular grass-tuft dark indentations & scattered bright gravel pebbles along mid-verge
  for (let i = 0; i < 240; i++) {
    const u = 0.14 + rand() * 0.72;
    const x = u * W;
    const y = rand() * H;
    const isPebble = rand() > 0.48;
    const rad = isPebble ? 1.5 + rand() * 3.8 : 3.5 + rand() * 8.5;
    const oys = wrapOffsets(y, H, rad + 2);
    for (const oy of oys) {
      if (isPebble) {
        const v = clampByte((1 - u) * 240 + 45);
        ctx.fillStyle = `rgba(${v},${v},${v},0.75)`;
        ctx.beginPath();
        ctx.ellipse(x, y + oy, rad, rad * 0.75, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const g = ctx.createRadialGradient(x, y + oy, 1, x, y + oy, rad);
        g.addColorStop(0, 'rgba(0,0,0,0.58)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  }

  // Ensure exact 100% opaque inner seam (x = 0..2) and exact 0% outer edge (x = W-4..W)
  const innerLock = ctx.createLinearGradient(0, 0, 12, 0);
  innerLock.addColorStop(0, 'rgba(255,255,255,1)');
  innerLock.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = innerLock;
  ctx.fillRect(0, 0, 12, H);

  const outerLock = ctx.createLinearGradient(W - 14, 0, W, 0);
  outerLock.addColorStop(0, 'rgba(0,0,0,0)');
  outerLock.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = outerLock;
  ctx.fillRect(W - 14, 0, 14, H);

  return finalizeTexture(c, 1, 1, false, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping);
}

/** Weathered oak/walnut tree bark texture with vertical ridges and lichen accents. */
function createBarkMaps(): SiteMaterialMaps {
  const S = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(7721);

  col.fillStyle = '#4e3e30';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(112,112,112)';
  bmp.fillRect(0, 0, S, S);

  // Seamless vertical bark plates & deep fissures (phase-locked sine wave for clean Y tiling)
  for (let i = 0; i < 110; i++) {
    const x = rand() * S;
    const w = 1.8 + rand() * 6.5;
    const dark = rand() > 0.50;
    const shift = (rand() - 0.5) * 28;
    const r = clampByte((dark ? 54 : 108) + shift);
    const g = clampByte((dark ? 43 : 88) + shift * 0.85);
    const b = clampByte((dark ? 34 : 68) + shift * 0.72);
    const amp = 1.8 + rand() * 2.6;
    const freq = (Math.PI * 2) / S;
    const phase = rand() * Math.PI * 2;
    const bv = dark ? 34 : 218;

    for (const ox of wrapOffsets(x, S, w + amp + 2)) {
      col.strokeStyle = `rgba(${r},${g},${b},0.76)`;
      col.lineWidth = w;
      col.beginPath();
      for (let y = 0; y <= S; y += 16) {
        const px = x + ox + Math.sin(y * freq + phase) * amp;
        if (y === 0) col.moveTo(px, y);
        else col.lineTo(px, y);
      }
      col.stroke();

      bmp.strokeStyle = `rgba(${bv},${bv},${bv},0.80)`;
      bmp.lineWidth = w;
      bmp.beginPath();
      for (let y = 0; y <= S; y += 16) {
        const px = x + ox + Math.sin(y * freq + phase) * amp;
        if (y === 0) bmp.moveTo(px, y);
        else bmp.lineTo(px, y);
      }
      bmp.stroke();
    }
  }

  // Subtle grey-green Charente bark lichen flecks
  for (let i = 0; i < 34; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const rad = 2 + rand() * 5.2;
    col.fillStyle = 'rgba(146,158,128,0.24)';
    col.beginPath();
    col.arc(x, y, rad, 0, Math.PI * 2);
    col.fill();
  }

  return {
    map: finalizeTexture(colC, 1, 2, true),
    bumpMap: finalizeTexture(bmpC, 1, 2, false),
    bumpScale: 0.068,
    roughness: 0.96,
    metalness: 0.0,
  };
}

/** Draws a botanical pointed ovate leaf silhouette centered at (0,0). */
function traceBotanicalLeaf(ctx: CanvasRenderingContext2D, rx: number, ry: number) {
  ctx.beginPath();
  ctx.moveTo(-rx, 0);
  ctx.quadraticCurveTo(0, -ry * 1.25, rx, 0);
  ctx.quadraticCurveTo(0, ry * 1.25, -rx, 0);
  ctx.closePath();
}

/**
 * Seamlessly tiled neutral botanical foliage texture (color + bump + roughness)
 * designed to multiply cleanly with per-instance `InstancedMesh` colors & vertex AO
 * in both summer and winter modes for deep volumetric canopy shading.
 */
function createFoliageLeafMaps(
  seed: number,
  density: number,
  variant: 'tree' | 'hedge'
): SiteMaterialMaps {
  const S = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(seed);

  // Shaded canopy interior base (deep enough for lush depth, bright enough not to muddy instanceColor)
  col.fillStyle = variant === 'hedge' ? '#a6b0a0' : '#aeb7a8';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(64,64,64)';
  bmp.fillRect(0, 0, S, S);
  rgh.fillStyle = 'rgb(248,248,248)'; // deeply matte shadow pockets
  rgh.fillRect(0, 0, S, S);

  // 1. Deep recessed interior canopy shadow pockets (seamless across borders)
  const pocketCount = Math.round(density * 0.28);
  for (let i = 0; i < pocketCount; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const rad = variant === 'hedge' ? 6 + rand() * 13 : 9 + rand() * 18;
    const oxs = wrapOffsets(x, S, rad);
    const oys = wrapOffsets(y, S, rad);
    for (const ox of oxs) {
      for (const oy of oys) {
        const g = col.createRadialGradient(x + ox, y + oy, 1, x + ox, y + oy, rad);
        g.addColorStop(0, 'rgba(54,64,52,0.56)');
        g.addColorStop(0.6, 'rgba(68,78,64,0.24)');
        g.addColorStop(1, 'rgba(68,78,64,0)');
        col.fillStyle = g;
        col.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);

        const bg = bmp.createRadialGradient(x + ox, y + oy, 1, x + ox, y + oy, rad);
        bg.addColorStop(0, 'rgba(18,18,18,0.62)');
        bg.addColorStop(1, 'rgba(18,18,18,0)');
        bmp.fillStyle = bg;
        bmp.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  }

  // 2. Three layered tiers of botanical pointed leaves (inner shaded -> mid -> sunlit outer tips)
  for (let i = 0; i < density; i++) {
    const tier = i / density; // 0..1 back-to-front depth
    const x = rand() * S;
    const y = rand() * S;
    const sizeScale = variant === 'hedge' ? 0.78 : 1.05;
    const rx = (3.0 + rand() * 4.8) * sizeScale;
    const ry = rx * (0.46 + rand() * 0.22);
    const rot = rand() * Math.PI * 2;

    // Back leaves deeper shadow, front leaves crisp sunlit tips
    const baseLum = 132 + tier * 108 + (rand() - 0.5) * 22;
    const warm = (rand() - 0.45) * 14 + tier * 6;
    const r = clampByte(baseLum + warm);
    const g = clampByte(baseLum + 8);
    const b = clampByte(baseLum - 8);
    const bv = clampByte(95 + tier * 145 + (rand() - 0.5) * 20);
    // Sunlit outer leaf blades have subtle natural waxy sheen (~0.66-0.78); inner leaves matte (~0.95)
    const rv = clampByte(242 - tier * 68 + (rand() - 0.5) * 16);

    const oxs = wrapOffsets(x, S, rx + 3);
    const oys = wrapOffsets(y, S, rx + 3);
    for (const ox of oxs) {
      for (const oy of oys) {
        col.save();
        col.translate(x + ox, y + oy);
        col.rotate(rot);
        // Subtle drop-shadow under outer leaves for rich tactile leaf overlap
        if (tier > 0.35) {
          col.fillStyle = 'rgba(42,50,40,0.34)';
          col.translate(0.9, 1.1);
          traceBotanicalLeaf(col, rx, ry);
          col.fill();
          col.translate(-0.9, -1.1);
        }
        col.fillStyle = `rgba(${r},${g},${b},0.94)`;
        traceBotanicalLeaf(col, rx, ry);
        col.fill();
        // Faint sunlit leaf midrib highlight on outer-tier leaves
        if (tier > 0.62) {
          col.strokeStyle = `rgba(${clampByte(r + 22)},${clampByte(g + 24)},${clampByte(b + 12)},0.38)`;
          col.lineWidth = 0.8;
          col.beginPath();
          col.moveTo(-rx * 0.68, 0);
          col.lineTo(rx * 0.68, 0);
          col.stroke();
        }
        col.restore();

        bmp.save();
        bmp.translate(x + ox, y + oy);
        bmp.rotate(rot);
        bmp.fillStyle = `rgba(${bv},${bv},${bv},0.90)`;
        traceBotanicalLeaf(bmp, rx, ry);
        bmp.fill();
        bmp.restore();

        rgh.save();
        rgh.translate(x + ox, y + oy);
        rgh.rotate(rot);
        rgh.fillStyle = `rgba(${rv},${rv},${rv},0.88)`;
        traceBotanicalLeaf(rgh, rx, ry);
        rgh.fill();
        rgh.restore();
      }
    }
  }

  return {
    map: finalizeTexture(colC, 2, 2, true),
    bumpMap: finalizeTexture(bmpC, 2, 2, false),
    roughnessMap: finalizeTexture(rghC, 2, 2, false),
    bumpScale: variant === 'hedge' ? 0.056 : 0.068,
    roughness: 1.0,
    metalness: 0.0,
  };
}

/** Cream/off-white horizontal lap siding for House 9's mobile home. */
/**
 * Mobile home exterior: vertical natural larch board-and-batten cladding (photos 05/2025).
 * One tile = 8 boards ≈ 1.0 m wide; callers set texture.repeat.x to the face width in metres.
 */
function createMobileHomeSidingMaps(): SiteMaterialMaps {
  const S = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(4580);

  const boards = 8;
  const bw = S / boards;
  bmp.fillStyle = 'rgb(200,200,200)';
  bmp.fillRect(0, 0, S, S);
  for (let i = 0; i < boards; i++) {
    const x0 = i * bw;
    const shift = (rand() - 0.5) * 30;
    const r = clampByte(196 + shift);
    const g = clampByte(146 + shift * 0.85);
    const b = clampByte(98 + shift * 0.7);
    col.fillStyle = `rgb(${r},${g},${b})`;
    col.fillRect(x0, 0, bw, S);
    // Vertical grain streaks
    for (let k = 0; k < 10; k++) {
      const gx = x0 + 2 + rand() * (bw - 4);
      const d = (rand() - 0.5) * 40;
      col.strokeStyle = `rgba(${clampByte(r + d)},${clampByte(g + d * 0.85)},${clampByte(b + d * 0.7)},0.5)`;
      col.lineWidth = 0.6 + rand() * 1.2;
      col.beginPath();
      col.moveTo(gx, 0);
      for (let y = 0; y <= S; y += 32) col.lineTo(gx + Math.sin((y / S) * Math.PI * 2 + k) * (0.5 + rand()), y);
      col.stroke();
    }
    // A knot now and then
    if (rand() < 0.5) {
      col.fillStyle = `rgba(${clampByte(r - 60)},${clampByte(g - 55)},${clampByte(b - 45)},0.7)`;
      col.beginPath();
      col.ellipse(x0 + bw * (0.3 + rand() * 0.4), rand() * S, 2 + rand() * 2, 3 + rand() * 3, 0, 0, Math.PI * 2);
      col.fill();
    }
    // Every other board is a batten: lit left edge, shadow on the right, raised in the bump map
    if (i % 2 === 1) {
      col.fillStyle = 'rgba(255,235,200,0.22)';
      col.fillRect(x0, 0, 2, S);
      col.fillStyle = 'rgba(50,30,12,0.55)';
      col.fillRect(x0 + bw - 3, 0, 3, S);
      bmp.fillStyle = 'rgb(245,245,245)';
      bmp.fillRect(x0 + 1, 0, bw - 2, S);
    }
    // Narrow dark joint between boards
    col.fillStyle = 'rgba(45,28,12,0.75)';
    col.fillRect(x0 + bw - 1, 0, 1, S);
    bmp.fillStyle = 'rgb(40,40,40)';
    bmp.fillRect(x0 + bw - 1, 0, 1, S);
  }

  return {
    map: finalizeTexture(colC, 1, 1, true),
    bumpMap: finalizeTexture(bmpC, 1, 1, false),
    bumpScale: 0.028,
    roughness: 0.82,
    metalness: 0.0,
  };
}

let cachedLibrary: SiteTextureLibrary | null = null;

/** Lazily builds and caches procedural textures for site environment meshes. */
export function getSiteTextureLibrary(): SiteTextureLibrary {
  if (!cachedLibrary) {
    cachedLibrary = {
      gravel: createGravelMaps(),
      calcaire: createCalcaireMaps(),
      bark: createBarkMaps(),
      foliageLeaf: createFoliageLeafMaps(8831, 520, 'tree'),
      hedgeFoliage: createFoliageLeafMaps(6123, 680, 'hedge'),
      mobileHomeSiding: createMobileHomeSidingMaps(),
      vergeAlpha: createDrivewayVergeAlphaMap(),
    };
  }
  return cachedLibrary;
}
