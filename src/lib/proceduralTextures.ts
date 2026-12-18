import * as THREE from 'three';
import { getFinishById, type FinishSpec } from './finishCatalog';

export interface PbrMaterialMaps {
  map: THREE.CanvasTexture;
  bumpMap?: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
  bumpScale?: number;
  roughness?: number;
  metalness?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

export interface HouseTextureLibrary {
  woodCladding: PbrMaterialMaps;
  terracottaTiles: PbrMaterialMaps;
  oakFloor: PbrMaterialMaps;
  ceramicTile: PbrMaterialMaps;
  woodDeck: PbrMaterialMaps;
  travertinePaving: PbrMaterialMaps;
  timberBeam: PbrMaterialMaps;
  woodSlats: PbrMaterialMaps;
  limeRender: PbrMaterialMaps;
  limeRenderWarm: PbrMaterialMaps;
  interiorPlaster: PbrMaterialMaps;
  osbBoard: PbrMaterialMaps;
  poolTile: PbrMaterialMaps;
  poolWater: PbrMaterialMaps;
}

/** Deterministic PRNG (Mulberry32) so procedural textures are reproducible. */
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

import { getPerfProfile } from './perfProfile';

/**
 * A square canvas of `size` design pixels. On the ultra tier the real canvas is 2× larger and
 * the context is scaled, so every pattern looks the same but draws at twice the detail.
 */
function makeCanvas(size = 512): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const k = typeof window === 'undefined' ? 1 : getPerfProfile().proceduralTextureScale;
  const c = document.createElement('canvas');
  c.width = size * k;
  c.height = size * k;
  const ctx = c.getContext('2d')!;
  if (k !== 1) ctx.setTransform(k, 0, 0, k, 0, 0);
  return [c, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean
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
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = perf.anisotropy;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/** Vertical Douglas-fir / weathered cedar wood cladding (House 9 exterior). */
function createWoodCladding(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(9001);

  const planks = 8; // 8 planks across 1.2m -> ~15cm per vertical board
  const pw = S / planks;

  for (let i = 0; i < planks; i++) {
    const x0 = i * pw;
    const toneShift = (rand() - 0.5) * 24;
    const baseR = clampByte(170 + toneShift);
    const baseG = clampByte(146 + toneShift * 0.9);
    const baseB = clampByte(118 + toneShift * 0.78);

    col.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
    col.fillRect(x0, 0, pw, S);

    bmp.fillStyle = 'rgb(195,195,195)';
    bmp.fillRect(x0, 0, pw, S);

    const rghBase = clampByte(198 + (rand() - 0.5) * 24);
    rgh.fillStyle = `rgb(${rghBase},${rghBase},${rghBase})`;
    rgh.fillRect(x0, 0, pw, S);

    // Fine vertical wood grain fibers
    for (let g = 0; g < 36; g++) {
      const gx = x0 + 3 + rand() * (pw - 6);
      const delta = (rand() - 0.5) * 26;
      col.strokeStyle = `rgba(${clampByte(baseR + delta)},${clampByte(baseG + delta)},${clampByte(baseB + delta)},0.38)`;
      col.lineWidth = 0.8 + rand() * 1.6;
      col.beginPath();
      col.moveTo(gx, 0);
      for (let y = 0; y <= S; y += 64) {
        col.lineTo(gx + Math.sin(y * 0.02 + g) * 1.8, y);
      }
      col.stroke();

      bmp.strokeStyle = delta > 0 ? 'rgba(220,220,220,0.22)' : 'rgba(155,155,155,0.22)';
      bmp.lineWidth = 1;
      bmp.beginPath();
      bmp.moveTo(gx, 0);
      bmp.lineTo(gx, S);
      bmp.stroke();
    }

    // Subtle horizontal board butt joint on some planks
    if (rand() > 0.35) {
      const jy = Math.floor(rand() * (S - 40) + 20);
      col.fillStyle = 'rgba(55,44,34,0.65)';
      col.fillRect(x0, jy, pw, 2);
      bmp.fillStyle = 'rgb(70,70,70)';
      bmp.fillRect(x0, jy, pw, 2);
    }

    // Deep vertical shadow-gap groove between cladding boards
    col.fillStyle = 'rgb(52,43,35)';
    col.fillRect(x0, 0, 4, S);
    col.fillStyle = 'rgba(255,244,230,0.14)';
    col.fillRect(x0 + 4, 0, 2, S);

    bmp.fillStyle = 'rgb(28,28,28)';
    bmp.fillRect(x0, 0, 4, S);
    bmp.fillStyle = 'rgb(235,235,235)';
    bmp.fillRect(x0 + 4, 0, 2, S);

    rgh.fillStyle = 'rgb(245,245,245)';
    rgh.fillRect(x0, 0, 4, S);
  }

  return {
    map: finalizeTexture(colC, 0.82, 0.45, true),
    bumpMap: finalizeTexture(bmpC, 0.82, 0.45, false),
    roughnessMap: finalizeTexture(rghC, 0.82, 0.45, false),
    bumpScale: 0.045,
    roughness: 0.9,
    metalness: 0.02,
  };
}

/** Charentais / Provençal canal terracotta roof tiles (Houses 9 & 11). */
function createTerracottaTiles(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(1107);

  const cols = 8; // 8 barrel columns per tile (~22cm pitch -> 1.75m tile width)
  const rows = 6; // 6 overlapping courses per tile (~35cm course -> 2.1m slope length)
  const cw = S / cols;
  const rh = S / rows;

  const palette = [
    [184, 92, 58],
    [172, 82, 50],
    [194, 108, 68],
    [160, 78, 48],
    [188, 100, 62],
    [152, 84, 56],
  ];

  for (let r = 0; r < rows; r++) {
    const y0 = r * rh;
    for (let c = 0; c < cols; c++) {
      const x0 = c * cw;
      const base = palette[Math.floor(rand() * palette.length)];
      const jitter = (rand() - 0.5) * 18;
      const br = clampByte(base[0] + jitter);
      const bg = clampByte(base[1] + jitter * 0.75);
      const bb = clampByte(base[2] + jitter * 0.6);

      // Curved barrel tile gradient across X (pan shadow -> ridge highlight -> shadow)
      const grad = col.createLinearGradient(x0, y0, x0 + cw, y0);
      grad.addColorStop(0.0, `rgb(${clampByte(br * 0.62)},${clampByte(bg * 0.62)},${clampByte(bb * 0.62)})`);
      grad.addColorStop(0.28, `rgb(${clampByte(br * 0.95)},${clampByte(bg * 0.95)},${clampByte(bb * 0.95)})`);
      grad.addColorStop(0.55, `rgb(${clampByte(br * 1.15)},${clampByte(bg * 1.12)},${clampByte(bb * 1.08)})`);
      grad.addColorStop(0.84, `rgb(${clampByte(br * 0.84)},${clampByte(bg * 0.84)},${clampByte(bb * 0.84)})`);
      grad.addColorStop(1.0, `rgb(${clampByte(br * 0.58)},${clampByte(bg * 0.58)},${clampByte(bb * 0.58)})`);
      col.fillStyle = grad;
      col.fillRect(x0, y0, cw, rh);

      // Subtle weathered speckle
      for (let k = 0; k < 12; k++) {
        const sx = x0 + rand() * cw;
        const sy = y0 + rand() * rh;
        col.fillStyle = rand() > 0.5 ? 'rgba(90,62,42,0.12)' : 'rgba(235,195,155,0.10)';
        col.fillRect(sx, sy, 3 + rand() * 5, 2 + rand() * 4);
      }

      // Horizontal course overlap shadow lip
      const lipGrad = col.createLinearGradient(0, y0, 0, y0 + 12);
      lipGrad.addColorStop(0, 'rgba(38,18,10,0.68)');
      lipGrad.addColorStop(1, 'rgba(38,18,10,0.0)');
      col.fillStyle = lipGrad;
      col.fillRect(x0, y0, cw, 12);

      // Barrel height bump profile
      const bGrad = bmp.createLinearGradient(x0, y0, x0 + cw, y0);
      bGrad.addColorStop(0.0, 'rgb(45,45,45)');
      bGrad.addColorStop(0.5, 'rgb(240,240,240)');
      bGrad.addColorStop(1.0, 'rgb(45,45,45)');
      bmp.fillStyle = bGrad;
      bmp.fillRect(x0, y0, cw, rh);
      bmp.fillStyle = 'rgb(22,22,22)';
      bmp.fillRect(x0, y0, cw, 5);

      const rVal = clampByte(208 + (rand() - 0.5) * 26);
      rgh.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rgh.fillRect(x0, y0, cw, rh);
    }
  }

  return {
    map: finalizeTexture(colC, 0.58, 0.48, true),
    bumpMap: finalizeTexture(bmpC, 0.58, 0.48, false),
    roughnessMap: finalizeTexture(rghC, 0.58, 0.48, false),
    bumpScale: 0.08,
    roughness: 0.86,
    metalness: 0.02,
  };
}

/** Wide-plank engineered European oak floor (Houses 9 & 11). */
function createOakFloor(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(4242);

  const strips = 8; // 8 planks across 1.44m (~18cm wide boards)
  const sh = S / strips;

  for (let i = 0; i < strips; i++) {
    const y0 = i * sh;
    const jointX = Math.floor(((i * 173 + 91) % S));

    // Split each strip into two plank sections across the butt joint
    const segments = [
      [0, jointX],
      [jointX, S],
    ];
    for (const [x0, x1] of segments) {
      const w = x1 - x0;
      if (w <= 0) continue;
      const shift = (rand() - 0.5) * 22;
      const r = clampByte(206 + shift);
      const g = clampByte(174 + shift * 0.85);
      const b = clampByte(132 + shift * 0.65);

      col.fillStyle = `rgb(${r},${g},${b})`;
      col.fillRect(x0, y0, w, sh);

      bmp.fillStyle = 'rgb(200,200,200)';
      bmp.fillRect(x0, y0, w, sh);

      const rVal = clampByte(142 + (rand() - 0.5) * 24);
      rgh.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rgh.fillRect(x0, y0, w, sh);

      // Horizontal oak wood grain fibers
      for (let f = 0; f < 22; f++) {
        const fy = y0 + 2 + rand() * (sh - 4);
        const d = (rand() - 0.5) * 24;
        col.strokeStyle = `rgba(${clampByte(r + d)},${clampByte(g + d)},${clampByte(b + d)},0.32)`;
        col.lineWidth = 0.8 + rand() * 1.4;
        col.beginPath();
        col.moveTo(x0, fy);
        col.bezierCurveTo(x0 + w * 0.33, fy + (rand() - 0.5) * 4, x0 + w * 0.66, fy + (rand() - 0.5) * 4, x1, fy);
        col.stroke();
      }
    }

    // Micro-bevel plank seam (horizontal & butt joint)
    col.fillStyle = 'rgba(92,70,46,0.55)';
    col.fillRect(0, y0, S, 2);
    col.fillRect(jointX, y0, 2, sh);

    bmp.fillStyle = 'rgb(65,65,65)';
    bmp.fillRect(0, y0, S, 2);
    bmp.fillRect(jointX, y0, 2, sh);

    rgh.fillStyle = 'rgb(235,235,235)';
    rgh.fillRect(0, y0, S, 2);
    rgh.fillRect(jointX, y0, 2, sh);
  }

  return {
    map: finalizeTexture(colC, 0.55, 0.68, true),
    bumpMap: finalizeTexture(bmpC, 0.55, 0.68, false),
    roughnessMap: finalizeTexture(rghC, 0.55, 0.68, false),
    bumpScale: 0.018,
    roughness: 0.58,
    metalness: 0.04,
  };
}

/** 60×60 cm warm limestone / porcelain wet-room & kitchen tile. */
function createCeramicTile(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(5512);

  const n = 4; // 4x4 grid = 2.4m x 2.4m (60cm tiles)
  const cell = S / n;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x0 = c * cell;
      const y0 = r * cell;
      const v = (rand() - 0.5) * 10;
      col.fillStyle = `rgb(${clampByte(222 + v)},${clampByte(216 + v)},${clampByte(206 + v)})`;
      col.fillRect(x0, y0, cell, cell);

      // Subtle stone clouding
      for (let k = 0; k < 14; k++) {
        col.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(155,148,136,0.08)';
        col.beginPath();
        col.arc(x0 + rand() * cell, y0 + rand() * cell, 8 + rand() * 20, 0, Math.PI * 2);
        col.fill();
      }
      bmp.fillStyle = 'rgb(215,215,215)';
      bmp.fillRect(x0, y0, cell, cell);
    }
  }

  // Crisp grout lines
  col.fillStyle = 'rgb(172,166,158)';
  bmp.fillStyle = 'rgb(80,80,80)';
  for (let i = 0; i < n; i++) {
    const p = i * cell;
    col.fillRect(0, p, S, 3);
    col.fillRect(p, 0, 3, S);
    bmp.fillRect(0, p, S, 3);
    bmp.fillRect(p, 0, 3, S);
  }

  return {
    map: finalizeTexture(colC, 0.42, 0.42, true),
    bumpMap: finalizeTexture(bmpC, 0.42, 0.42, false),
    bumpScale: 0.014,
    roughness: 0.62,
    metalness: 0.05,
  };
}

/** Grooved hardwood terrace decking (House 9 covered terrace). */
function createWoodDeck(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(7331);

  const boards = 8;
  const bw = S / boards;

  for (let i = 0; i < boards; i++) {
    const x0 = i * bw;
    const shift = (rand() - 0.5) * 20;
    const r = clampByte(156 + shift);
    const g = clampByte(116 + shift * 0.85);
    const b = clampByte(80 + shift * 0.65);

    col.fillStyle = `rgb(${r},${g},${b})`;
    col.fillRect(x0, 0, bw, S);
    bmp.fillStyle = 'rgb(195,195,195)';
    bmp.fillRect(x0, 0, bw, S);

    // Anti-slip decking grooves
    for (let g = 8; g < bw - 6; g += 8) {
      col.fillStyle = 'rgba(72,48,28,0.16)';
      col.fillRect(x0 + g, 0, 2, S);
      bmp.fillStyle = 'rgb(155,155,155)';
      bmp.fillRect(x0 + g, 0, 2, S);
    }

    // Dark drainage gap between terrace boards
    col.fillStyle = 'rgb(42,30,22)';
    col.fillRect(x0, 0, 5, S);
    bmp.fillStyle = 'rgb(20,20,20)';
    bmp.fillRect(x0, 0, 5, S);
  }

  return {
    map: finalizeTexture(colC, 0.85, 0.5, true),
    bumpMap: finalizeTexture(bmpC, 0.85, 0.5, false),
    bumpScale: 0.035,
    roughness: 0.82,
    metalness: 0.02,
  };
}

/** Warm Provençal travertine stone paving (House 11 terrace & pool surround). */
function createTravertinePaving(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(8821);

  const rows = 6;
  const cols = 4;
  const rh = S / rows;
  const cw = S / cols;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rh;
    const offset = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x0 = c * cw + offset;
      const shift = (rand() - 0.5) * 18;
      const cr = clampByte(212 + shift);
      const cg = clampByte(202 + shift * 0.95);
      const cb = clampByte(184 + shift * 0.85);

      col.fillStyle = `rgb(${cr},${cg},${cb})`;
      col.fillRect(x0, y0, cw, rh);
      bmp.fillStyle = 'rgb(210,210,210)';
      bmp.fillRect(x0, y0, cw, rh);

      // Travertine mineral veins & pores
      for (let p = 0; p < 16; p++) {
        const px = x0 + rand() * cw;
        const py = y0 + rand() * rh;
        col.fillStyle = rand() > 0.45 ? 'rgba(155,142,122,0.18)' : 'rgba(246,240,230,0.18)';
        col.fillRect(px, py, 6 + rand() * 14, 1.5 + rand() * 2);
      }

      // Mortar joints
      col.strokeStyle = 'rgb(154,146,134)';
      col.lineWidth = 3;
      col.strokeRect(x0, y0, cw, rh);
      bmp.strokeStyle = 'rgb(75,75,75)';
      bmp.lineWidth = 3;
      bmp.strokeRect(x0, y0, cw, rh);
    }
  }

  return {
    map: finalizeTexture(colC, 0.42, 0.42, true),
    bumpMap: finalizeTexture(bmpC, 0.42, 0.42, false),
    bumpScale: 0.022,
    roughness: 0.78,
    metalness: 0.02,
  };
}

/** Structural Douglas-fir / glulam timber grain (House 9 vaulted ceiling trusses). */
function createTimberBeam(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(3141);

  col.fillStyle = 'rgb(162,118,76)';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(190,190,190)';
  bmp.fillRect(0, 0, S, S);

  for (let i = 0; i < 90; i++) {
    const y = rand() * S;
    const d = (rand() - 0.5) * 32;
    col.strokeStyle = `rgba(${clampByte(158 + d)},${clampByte(114 + d * 0.85)},${clampByte(72 + d * 0.7)},0.45)`;
    col.lineWidth = 1.5 + rand() * 3.5;
    col.beginPath();
    col.moveTo(0, y);
    col.bezierCurveTo(S * 0.33, y + (rand() - 0.5) * 14, S * 0.66, y + (rand() - 0.5) * 14, S, y);
    col.stroke();

    bmp.strokeStyle = d > 0 ? 'rgba(225,225,225,0.28)' : 'rgba(130,130,130,0.28)';
    bmp.lineWidth = 1.5;
    bmp.beginPath();
    bmp.moveTo(0, y);
    bmp.lineTo(S, y);
    bmp.stroke();
  }

  return {
    map: finalizeTexture(colC, 0.6, 0.6, true),
    bumpMap: finalizeTexture(bmpC, 0.6, 0.6, false),
    bumpScale: 0.025,
    roughness: 0.74,
    metalness: 0.02,
  };
}

/** Vertical oak acoustic slat paneling ("parement intérieur bois" on House 9). */
function createWoodSlats(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(6060);

  const slats = 16;
  const sw = S / slats;

  // Dark acoustic felt backing
  col.fillStyle = 'rgb(42,39,36)';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(30,30,30)';
  bmp.fillRect(0, 0, S, S);

  for (let i = 0; i < slats; i++) {
    const x0 = i * sw + 4;
    const w = sw - 8;
    const shift = (rand() - 0.5) * 20;
    col.fillStyle = `rgb(${clampByte(188 + shift)},${clampByte(148 + shift * 0.85)},${clampByte(104 + shift * 0.68)})`;
    col.fillRect(x0, 0, w, S);
    bmp.fillStyle = 'rgb(230,230,230)';
    bmp.fillRect(x0, 0, w, S);

    // Fine slat grain
    for (let g = 0; g < 6; g++) {
      const gx = x0 + 2 + rand() * (w - 4);
      col.strokeStyle = 'rgba(115,82,50,0.28)';
      col.lineWidth = 1;
      col.beginPath();
      col.moveTo(gx, 0);
      col.lineTo(gx, S);
      col.stroke();
    }
  }

  return {
    map: finalizeTexture(colC, 1.15, 0.5, true),
    bumpMap: finalizeTexture(bmpC, 1.15, 0.5, false),
    bumpScale: 0.04,
    roughness: 0.68,
    metalness: 0.03,
  };
}

/** Troweled French mineral lime render / crépi (House 9 Atelier & House 11 walls). */
function createLimeRender(baseRgb: [number, number, number], seed: number): PbrMaterialMaps {
  const S = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(seed);

  col.fillStyle = `rgb(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]})`;
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(160,160,160)';
  bmp.fillRect(0, 0, S, S);

  // Subtle mineral plaster aggregate + trowel variation
  for (let i = 0; i < 3600; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const d = (rand() - 0.5) * 16;
    col.fillStyle = `rgba(${clampByte(baseRgb[0] + d)},${clampByte(baseRgb[1] + d)},${clampByte(baseRgb[2] + d)},0.38)`;
    col.fillRect(x, y, 2, 2);

    const b = clampByte(160 + d * 2.5);
    bmp.fillStyle = `rgb(${b},${b},${b})`;
    bmp.fillRect(x, y, 2, 2);
  }

  return {
    map: finalizeTexture(colC, 0.9, 0.9, true),
    bumpMap: finalizeTexture(bmpC, 0.9, 0.9, false),
    bumpScale: 0.015,
    roughness: 0.92,
    metalness: 0.01,
  };
}

/** Soft matte interior gypsum plaster with ultra-fine texture. */
function createInteriorPlaster(): PbrMaterialMaps {
  const S = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(2026);

  // RAL 9010 Pure White (approx. sRGB 241, 236, 225): the painted plaster of both houses (16/12)
  col.fillStyle = 'rgb(241,236,225)';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(160,160,160)';
  bmp.fillRect(0, 0, S, S);

  for (let i = 0; i < 1600; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const d = (rand() - 0.5) * 8;
    col.fillStyle = `rgba(${clampByte(239 + d)},${clampByte(234 + d)},${clampByte(223 + d)},0.35)`;
    col.fillRect(x, y, 2, 2);
    const b = clampByte(160 + d * 1.4);
    bmp.fillStyle = `rgb(${b},${b},${b})`;
    bmp.fillRect(x, y, 2, 2);
  }

  return {
    map: finalizeTexture(colC, 0.8, 0.8, true),
    bumpMap: finalizeTexture(bmpC, 0.8, 0.8, false),
    bumpScale: 0.005,
    roughness: 0.92,
    metalness: 0.0,
  };
}

/** Azure ceramic pool mosaic liner tiles (House 11 swimming pool basin). */
function createPoolTile(): PbrMaterialMaps {
  const S = 256;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(9911);

  const n = 8;
  const cell = S / n;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const shift = (rand() - 0.5) * 24;
      col.fillStyle = `rgb(${clampByte(46 + shift * 0.6)},${clampByte(142 + shift)},${clampByte(178 + shift)})`;
      col.fillRect(c * cell, r * cell, cell, cell);
      bmp.fillStyle = 'rgb(215,215,215)';
      bmp.fillRect(c * cell, r * cell, cell, cell);
    }
  }
  col.fillStyle = 'rgba(215,240,248,0.65)';
  bmp.fillStyle = 'rgb(95,95,95)';
  for (let i = 0; i < n; i++) {
    const p = i * cell;
    col.fillRect(0, p, S, 2);
    col.fillRect(p, 0, 2, S);
    bmp.fillRect(0, p, S, 2);
    bmp.fillRect(p, 0, 2, S);
  }

  return {
    map: finalizeTexture(colC, 1.2, 1.2, true),
    bumpMap: finalizeTexture(bmpC, 1.2, 1.2, false),
    bumpScale: 0.012,
    roughness: 0.35,
    metalness: 0.08,
  };
}

/** Sunlit turquoise swimming pool water with gentle caustics & ripples. */
function createPoolWater(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(7711);

  col.fillStyle = 'rgb(42,184,218)';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(128,128,128)';
  bmp.fillRect(0, 0, S, S);

  // Soft sunlit caustic rings
  for (let i = 0; i < 65; i++) {
    const cx = rand() * S;
    const cy = rand() * S;
    const rad = 14 + rand() * 34;
    col.strokeStyle = 'rgba(210,250,255,0.28)';
    col.lineWidth = 2.5;
    col.beginPath();
    col.arc(cx, cy, rad, 0, Math.PI * 2);
    col.stroke();

    bmp.strokeStyle = 'rgba(220,220,220,0.35)';
    bmp.lineWidth = 4;
    bmp.beginPath();
    bmp.arc(cx, cy, rad, 0, Math.PI * 2);
    bmp.stroke();
  }

  return {
    map: finalizeTexture(colC, 0.38, 0.38, true),
    bumpMap: finalizeTexture(bmpC, 0.38, 0.38, false),
    bumpScale: 0.025,
    roughness: 0.08,
    metalness: 0.14,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  };
}

/** 12. Oriented Strand Board (OSB) — warm golden wood flakes compressed in overlapping angles with subtle panel seams. */
function createOsbBoard(): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const rand = mulberry32(2029);

  col.fillStyle = '#c4a067';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = '#808080';
  bmp.fillRect(0, 0, S, S);

  const palettes = [
    [206, 173, 114],
    [188, 148, 88],
    [218, 189, 134],
    [164, 126, 72],
    [196, 158, 98],
    [146, 108, 60],
  ];

  // Layered compressed wood strands (tileable wrap-around)
  for (let i = 0; i < 1150; i++) {
    const cx = rand() * S;
    const cy = rand() * S;
    const len = 18 + rand() * 44;
    const wid = 4 + rand() * 10;
    const ang = (rand() - 0.5) * Math.PI;
    const [r, g, b] = palettes[Math.floor(rand() * palettes.length)];
    const jitter = Math.round((rand() - 0.5) * 18);
    const fill = `rgb(${clampByte(r + jitter)},${clampByte(g + jitter)},${clampByte(b + jitter)})`;
    const bVal = clampByte(112 + Math.round((rand() - 0.5) * 65));
    const bFill = `rgb(${bVal},${bVal},${bVal})`;

    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px < -50 || px > S + 50 || py < -50 || py > S + 50) continue;
        col.save();
        col.translate(px, py);
        col.rotate(ang);
        col.fillStyle = fill;
        col.fillRect(-len / 2, -wid / 2, len, wid);
        col.strokeStyle = 'rgba(92,64,30,0.22)';
        col.lineWidth = 0.7;
        col.strokeRect(-len / 2, -wid / 2, len, wid);
        col.restore();

        bmp.save();
        bmp.translate(px, py);
        bmp.rotate(ang);
        bmp.fillStyle = bFill;
        bmp.fillRect(-len / 2, -wid / 2, len, wid);
        bmp.restore();
      }
    }
  }

  // Subtle vertical OSB board seam at x = 0 / S/2 (1.25m panel width)
  col.fillStyle = 'rgba(72,48,22,0.34)';
  col.fillRect(0, 0, 2, S);
  col.fillRect(S / 2, 0, 2, S);
  bmp.fillStyle = '#383838';
  bmp.fillRect(0, 0, 2, S);
  bmp.fillRect(S / 2, 0, 2, S);

  return {
    map: finalizeTexture(colC, 0.55, 0.55, true),
    bumpMap: finalizeTexture(bmpC, 0.55, 0.55, false),
    bumpScale: 0.022,
    roughness: 0.88,
    metalness: 0.0,
  };
}

let cachedLibrary: HouseTextureLibrary | null = null;

/** Lazily create and cache the shared procedural PBR texture library once per browser session. */
export function getHouseTextureLibrary(): HouseTextureLibrary {
  if (cachedLibrary) return cachedLibrary;
  cachedLibrary = {
    woodCladding: createWoodCladding(),
    terracottaTiles: createTerracottaTiles(),
    oakFloor: createOakFloor(),
    ceramicTile: createCeramicTile(),
    woodDeck: createWoodDeck(),
    travertinePaving: createTravertinePaving(),
    timberBeam: createTimberBeam(),
    woodSlats: createWoodSlats(),
    limeRender: createLimeRender([223, 217, 206], 1901),
    limeRenderWarm: createLimeRender([230, 220, 201], 1911),
    interiorPlaster: createInteriorPlaster(),
    osbBoard: createOsbBoard(),
    poolTile: createPoolTile(),
    poolWater: createPoolWater(),
  };
  return cachedLibrary;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Interior Material & Finish Studio — Procedural Architectural PBR Library
// Cached lazily per finishId so GPU memory is bounded and never leaks.
// ═══════════════════════════════════════════════════════════════════════════════

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeFinishMaps(
  colC: HTMLCanvasElement,
  bmpC: HTMLCanvasElement,
  rghC: HTMLCanvasElement,
  spec: FinishSpec
): PbrMaterialMaps {
  const repeatX = 1 / spec.tileSizeM[0];
  const repeatY = 1 / spec.tileSizeM[1];
  return {
    map: finalizeTexture(colC, repeatX, repeatY, true),
    bumpMap: finalizeTexture(bmpC, repeatX, repeatY, false),
    roughnessMap: finalizeTexture(rghC, repeatX, repeatY, false),
    bumpScale: spec.bumpScale,
    roughness: spec.roughness,
    metalness: spec.metalness,
  };
}

/** Wide-plank engineered oak (natural or bleached Nordic). */
function genWoodPlankFinish(spec: FinishSpec, seed: number, baseRgb: [number, number, number], seamRgb: [number, number, number], baseRoughByte: number): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(seed);

  const strips = 8;
  const sh = S / strips;

  for (let i = 0; i < strips; i++) {
    const y0 = i * sh;
    const jointX = Math.floor((i * 197 + 83) % S);
    const segments: [number, number][] = [
      [0, jointX],
      [jointX, S],
    ];
    for (const [x0, x1] of segments) {
      const w = x1 - x0;
      if (w <= 0) continue;
      const shift = (rand() - 0.5) * 20;
      const r = clampByte(baseRgb[0] + shift);
      const g = clampByte(baseRgb[1] + shift * 0.9);
      const b = clampByte(baseRgb[2] + shift * 0.78);

      col.fillStyle = `rgb(${r},${g},${b})`;
      col.fillRect(x0, y0, w, sh);
      bmp.fillStyle = 'rgb(202,202,202)';
      bmp.fillRect(x0, y0, w, sh);
      const rv = clampByte(baseRoughByte + (rand() - 0.5) * 22);
      rgh.fillStyle = `rgb(${rv},${rv},${rv})`;
      rgh.fillRect(x0, y0, w, sh);

      // Flowing grain fibers + subtle medullary rays
      for (let f = 0; f < 28; f++) {
        const fy = y0 + 2 + rand() * (sh - 4);
        const d = (rand() - 0.5) * 22;
        col.strokeStyle = `rgba(${clampByte(r + d)},${clampByte(g + d * 0.9)},${clampByte(b + d * 0.8)},0.34)`;
        col.lineWidth = 0.7 + rand() * 1.5;
        col.beginPath();
        col.moveTo(x0, fy);
        col.bezierCurveTo(
          x0 + w * 0.33,
          fy + (rand() - 0.5) * 4.5,
          x0 + w * 0.66,
          fy + (rand() - 0.5) * 4.5,
          x1,
          fy
        );
        col.stroke();

        const bLine = d > 0 ? 216 : 184;
        bmp.strokeStyle = `rgba(${bLine},${bLine},${bLine},0.22)`;
        bmp.lineWidth = 0.8;
        bmp.beginPath();
        bmp.moveTo(x0, fy);
        bmp.lineTo(x1, fy);
        bmp.stroke();
      }

      // Occasional small organic oak knot
      if (rand() > 0.72 && w > 90) {
        const kx = x0 + 24 + rand() * (w - 48);
        const ky = y0 + 12 + rand() * (sh - 24);
        const krx = 5 + rand() * 5;
        const kry = 2.5 + rand() * 2.5;
        col.fillStyle = `rgba(${clampByte(r - 45)},${clampByte(g - 42)},${clampByte(b - 36)},0.52)`;
        col.beginPath();
        col.ellipse(kx, ky, krx, kry, 0, 0, Math.PI * 2);
        col.fill();
        bmp.fillStyle = 'rgb(140,140,140)';
        bmp.beginPath();
        bmp.ellipse(kx, ky, krx, kry, 0, 0, Math.PI * 2);
        bmp.fill();
      }
    }

    // Micro-bevel seams
    col.fillStyle = `rgba(${seamRgb[0]},${seamRgb[1]},${seamRgb[2]},0.58)`;
    col.fillRect(0, y0, S, 2);
    col.fillRect(jointX, y0, 2, sh);
    bmp.fillStyle = 'rgb(62,62,62)';
    bmp.fillRect(0, y0, S, 2);
    bmp.fillRect(jointX, y0, 2, sh);
    rgh.fillStyle = 'rgb(240,240,240)';
    rgh.fillRect(0, y0, S, 2);
    rgh.fillRect(jointX, y0, 2, sh);
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

/** Seamless architectural herringbone warm oak parquet. */
function genHerringboneOakFinish(spec: FinishSpec): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(4301);

  col.fillStyle = 'rgb(184,146,100)';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(198,198,198)';
  bmp.fillRect(0, 0, S, S);
  rgh.fillStyle = 'rgb(142,142,142)';
  rgh.fillRect(0, 0, S, S);

  // Tileable herringbone lattice on a 64px unit cell (8×8 cells across 512px)
  // Each plank is 3 units long × 1 unit wide (96px × 32px), laid horizontally & vertically
  // then rotated 45° inside a seamlessly wrapping lattice using integer step offsets.
  const u = 32; // plank width in px
  const L = u * 3; // plank length = 96px
  const cols = S / u;
  const rows = S / u;

  const drawBlock = (
    ctxC: CanvasRenderingContext2D,
    ctxB: CanvasRenderingContext2D,
    ctxR: CanvasRenderingContext2D,
    bx: number,
    by: number,
    bw: number,
    bh: number,
    horizontal: boolean,
    tone: number,
    rghVal: number
  ) => {
    const r = clampByte(192 + tone);
    const g = clampByte(152 + tone * 0.85);
    const b = clampByte(106 + tone * 0.65);

    // Draw wrapped across edges so 512×512 tiles seamlessly
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const x = bx + ox;
        const y = by + oy;
        if (x + bw < 0 || x > S || y + bh < 0 || y > S) continue;

        ctxC.fillStyle = `rgb(${r},${g},${b})`;
        ctxC.fillRect(x, y, bw, bh);

        // Directional grain
        for (let k = 0; k < 7; k++) {
          const d = (k % 2 === 0 ? 1 : -1) * (8 + (k * 3) % 10);
          ctxC.strokeStyle = `rgba(${clampByte(r + d)},${clampByte(g + d * 0.85)},${clampByte(b + d * 0.7)},0.26)`;
          ctxC.lineWidth = 1;
          ctxC.beginPath();
          if (horizontal) {
            const gy = y + 3 + (k / 7) * (bh - 6);
            ctxC.moveTo(x + 1, gy);
            ctxC.lineTo(x + bw - 1, gy);
          } else {
            const gx = x + 3 + (k / 7) * (bw - 6);
            ctxC.moveTo(gx, y + 1);
            ctxC.lineTo(gx, y + bh - 1);
          }
          ctxC.stroke();
        }

        // Crisp bevel seam
        ctxC.strokeStyle = 'rgba(84,60,36,0.62)';
        ctxC.lineWidth = 1.6;
        ctxC.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1);

        ctxB.fillStyle = 'rgb(206,206,206)';
        ctxB.fillRect(x, y, bw, bh);
        ctxB.strokeStyle = 'rgb(58,58,58)';
        ctxB.lineWidth = 2;
        ctxB.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1);

        // Alternating directional sheen makes herringbone catch sunlight realistically
        ctxR.fillStyle = `rgb(${rghVal},${rghVal},${rghVal})`;
        ctxR.fillRect(x, y, bw, bh);
        ctxR.strokeStyle = 'rgb(235,235,235)';
        ctxR.lineWidth = 2;
        ctxR.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1);
      }
    }
  };

  for (let row = 0; row < rows; row++) {
    for (let colIdx = 0; colIdx < cols; colIdx++) {
      // Classic herringbone offset step: every 2 units alternates H & V along diagonals
      const phase = ((colIdx - row) % 6 + 6) % 6;
      if (phase === 0) {
        const tone = (rand() - 0.5) * 26;
        drawBlock(col, bmp, rgh, colIdx * u, row * u, L, u, true, tone, clampByte(126 + (rand() - 0.5) * 18));
      } else if (phase === 3) {
        const tone = (rand() - 0.5) * 26 - 6;
        drawBlock(col, bmp, rgh, colIdx * u, row * u, u, L, false, tone, clampByte(152 + (rand() - 0.5) * 18));
      }
    }
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

/** Stone & porcelain tile generator (travertine, honed limestone, large porcelain, terracotta tomette). */
function genStoneTileFinish(
  spec: FinishSpec,
  opts: {
    seed: number;
    rows: number;
    cols: number;
    runningBond: boolean;
    baseRgb: [number, number, number];
    groutRgb: [number, number, number];
    groutPx: number;
    tileJitter: number;
    /** 'glaze': plain glazed wall tile, no veining or clouding (only tone jitter + grout). */
    veinStyle: 'travertine' | 'limestone' | 'porcelain' | 'terracotta' | 'glaze';
    roughByte: number;
  }
): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(opts.seed);

  const rh = S / opts.rows;
  const cw = S / opts.cols;

  for (let r = 0; r < opts.rows; r++) {
    const y0 = r * rh;
    const xOff = opts.runningBond && r % 2 === 1 ? cw * 0.5 : 0;
    for (let c = -1; c <= opts.cols; c++) {
      const x0 = c * cw + xOff;
      const shift = (rand() - 0.5) * opts.tileJitter;
      const warmVar = opts.veinStyle === 'terracotta' ? (rand() - 0.5) * 16 : 0;
      const cr = clampByte(opts.baseRgb[0] + shift + warmVar);
      const cg = clampByte(opts.baseRgb[1] + shift * 0.92 + warmVar * 0.4);
      const cb = clampByte(opts.baseRgb[2] + shift * 0.84);

      col.fillStyle = `rgb(${cr},${cg},${cb})`;
      col.fillRect(x0, y0, cw, rh);

      bmp.fillStyle = 'rgb(212,212,212)';
      bmp.fillRect(x0, y0, cw, rh);

      const rv = clampByte(opts.roughByte + (rand() - 0.5) * 20);
      rgh.fillStyle = `rgb(${rv},${rv},${rv})`;
      rgh.fillRect(x0, y0, cw, rh);

      if (opts.veinStyle === 'travertine') {
        // Horizontal porous mineral strata
        for (let k = 0; k < 24; k++) {
          const px = x0 + rand() * cw;
          const py = y0 + rand() * rh;
          const pw = 10 + rand() * 26;
          const ph = 1.2 + rand() * 2.2;
          const isDark = rand() > 0.42;
          col.fillStyle = isDark ? 'rgba(150,136,114,0.22)' : 'rgba(248,243,233,0.24)';
          col.fillRect(px, py, pw, ph);
          if (isDark) {
            bmp.fillStyle = 'rgba(145,145,145,0.45)';
            bmp.fillRect(px, py, pw * 0.7, ph);
            rgh.fillStyle = 'rgba(225,225,225,0.4)';
            rgh.fillRect(px, py, pw * 0.7, ph);
          }
        }
      } else if (opts.veinStyle === 'limestone') {
        // Soft fossil clouds and warm mineral flecks
        for (let k = 0; k < 18; k++) {
          col.fillStyle = rand() > 0.5 ? 'rgba(250,245,235,0.12)' : 'rgba(152,140,122,0.12)';
          col.beginPath();
          col.arc(x0 + rand() * cw, y0 + rand() * rh, 6 + rand() * 20, 0, Math.PI * 2);
          col.fill();
        }
        for (let k = 0; k < 14; k++) {
          col.fillStyle = 'rgba(130,118,100,0.22)';
          col.fillRect(x0 + rand() * cw, y0 + rand() * rh, 2, 2);
        }
      } else if (opts.veinStyle === 'porcelain') {
        // Subtle architectural clouding
        for (let k = 0; k < 16; k++) {
          col.fillStyle = rand() > 0.5 ? 'rgba(245,243,238,0.08)' : 'rgba(128,122,114,0.08)';
          col.beginPath();
          col.ellipse(x0 + rand() * cw, y0 + rand() * rh, 12 + rand() * 28, 6 + rand() * 14, rand() * Math.PI, 0, Math.PI * 2);
          col.fill();
        }
      } else if (opts.veinStyle === 'terracotta') {
        // Organic kiln shading + fine clay grog speckle
        const grad = col.createRadialGradient(
          x0 + cw * (0.3 + rand() * 0.4),
          y0 + rh * (0.3 + rand() * 0.4),
          4,
          x0 + cw * 0.5,
          y0 + rh * 0.5,
          cw * 0.8
        );
        grad.addColorStop(0, 'rgba(235,165,118,0.16)');
        grad.addColorStop(1, 'rgba(88,36,20,0.16)');
        col.fillStyle = grad;
        col.fillRect(x0, y0, cw, rh);
        for (let k = 0; k < 18; k++) {
          col.fillStyle = rand() > 0.5 ? 'rgba(72,32,18,0.18)' : 'rgba(235,195,160,0.14)';
          col.fillRect(x0 + rand() * cw, y0 + rand() * rh, 2 + rand() * 3, 2);
        }
      }

      // Grout joints
      col.strokeStyle = `rgb(${opts.groutRgb[0]},${opts.groutRgb[1]},${opts.groutRgb[2]})`;
      col.lineWidth = opts.groutPx;
      col.strokeRect(x0, y0, cw, rh);

      bmp.strokeStyle = 'rgb(76,76,76)';
      bmp.lineWidth = opts.groutPx + 0.5;
      bmp.strokeRect(x0, y0, cw, rh);

      rgh.strokeStyle = 'rgb(240,240,240)';
      rgh.lineWidth = opts.groutPx + 0.5;
      rgh.strokeRect(x0, y0, cw, rh);
    }
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

/** Seamless troweled polished microcement (béton ciré). */
function genMicrocementFinish(spec: FinishSpec): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(5911);
  const [br, bg, bb] = hexToRgbTuple(spec.swatchHex);

  col.fillStyle = `rgb(${br},${bg},${bb})`;
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(176,176,176)';
  bmp.fillRect(0, 0, S, S);
  rgh.fillStyle = 'rgb(96,96,96)';
  rgh.fillRect(0, 0, S, S);

  // Overlapping mineral trowel clouds wrapped seamlessly
  for (let i = 0; i < 85; i++) {
    const cx = rand() * S;
    const cy = rand() * S;
    const rad = 28 + rand() * 72;
    const d = (rand() - 0.5) * 26;
    const rghCloud = clampByte(92 + (rand() - 0.5) * 44);
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + rad < 0 || px - rad > S || py + rad < 0 || py - rad > S) continue;
        const grad = col.createRadialGradient(px, py, 2, px, py, rad);
        grad.addColorStop(0, `rgba(${clampByte(br + d)},${clampByte(bg + d)},${clampByte(bb + d)},0.18)`);
        grad.addColorStop(1, `rgba(${clampByte(br + d)},${clampByte(bg + d)},${clampByte(bb + d)},0)`);
        col.fillStyle = grad;
        col.beginPath();
        col.arc(px, py, rad, 0, Math.PI * 2);
        col.fill();

        const rGrad = rgh.createRadialGradient(px, py, 2, px, py, rad);
        rGrad.addColorStop(0, `rgba(${rghCloud},${rghCloud},${rghCloud},0.22)`);
        rGrad.addColorStop(1, `rgba(${rghCloud},${rghCloud},${rghCloud},0)`);
        rgh.fillStyle = rGrad;
        rgh.beginPath();
        rgh.arc(px, py, rad, 0, Math.PI * 2);
        rgh.fill();
      }
    }
  }

  // Subtle trowel arc marks in bump map
  for (let i = 0; i < 60; i++) {
    const ax = rand() * S;
    const ay = rand() * S;
    const ar = 25 + rand() * 55;
    const a0 = rand() * Math.PI * 2;
    bmp.strokeStyle = rand() > 0.5 ? 'rgba(205,205,205,0.22)' : 'rgba(145,145,145,0.22)';
    bmp.lineWidth = 2 + rand() * 3;
    bmp.beginPath();
    bmp.arc(ax, ay, ar, a0, a0 + 0.8 + rand() * 0.9);
    bmp.stroke();
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

/** Matte painted / plaster / limewash architectural wall finish. */
function genWallPaintOrPlasterFinish(
  spec: FinishSpec,
  seed: number,
  style: 'matte' | 'limewash' | 'plaster'
): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(seed);
  const [br, bg, bb] = hexToRgbTuple(spec.swatchHex);

  col.fillStyle = `rgb(${br},${bg},${bb})`;
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(165,165,165)';
  bmp.fillRect(0, 0, S, S);
  const baseRgh = clampByte(spec.roughness * 255);
  rgh.fillStyle = `rgb(${baseRgh},${baseRgh},${baseRgh})`;
  rgh.fillRect(0, 0, S, S);

  if (style === 'limewash' || style === 'plaster') {
    const strokes = style === 'limewash' ? 140 : 95;
    for (let i = 0; i < strokes; i++) {
      const cx = rand() * S;
      const cy = rand() * S;
      const rx = 24 + rand() * 68;
      const ry = style === 'limewash' ? 10 + rand() * 26 : 16 + rand() * 44;
      const angle = (rand() - 0.5) * (style === 'limewash' ? 1.4 : Math.PI);
      const d = (rand() - 0.5) * (style === 'limewash' ? 30 : 20);

      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          const px = cx + ox;
          const py = cy + oy;
          if (px + rx < 0 || px - rx > S || py + rx < 0 || py - rx > S) continue;
          col.save();
          col.translate(px, py);
          col.rotate(angle);
          col.fillStyle = `rgba(${clampByte(br + d)},${clampByte(bg + d * 0.94)},${clampByte(bb + d * 0.88)},0.16)`;
          col.beginPath();
          col.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          col.fill();
          col.restore();

          const bTone = clampByte(165 + d * 1.4);
          bmp.save();
          bmp.translate(px, py);
          bmp.rotate(angle);
          bmp.fillStyle = `rgba(${bTone},${bTone},${bTone},0.18)`;
          bmp.beginPath();
          bmp.ellipse(0, 0, rx * 0.8, ry * 0.8, 0, 0, Math.PI * 2);
          bmp.fill();
          bmp.restore();
        }
      }
    }
  }

  // Fine mineral grain across all walls so light doesn't look plastic
  const grainCount = style === 'matte' ? 3200 : 4800;
  const grainAmp = style === 'matte' ? 8 : 14;
  for (let i = 0; i < grainCount; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const d = (rand() - 0.5) * grainAmp;
    col.fillStyle = `rgba(${clampByte(br + d)},${clampByte(bg + d)},${clampByte(bb + d)},0.3)`;
    col.fillRect(x, y, 2, 2);
    const b = clampByte(165 + d * 2.2);
    bmp.fillStyle = `rgb(${b},${b},${b})`;
    bmp.fillRect(x, y, 2, 2);
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

/** Vertical oak acoustic slat paneling (tasseaux bois). */
function genOakSlatsFinish(spec: FinishSpec): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(6161);

  const slats = 16;
  const sw = S / slats;

  // Deep acoustic felt backing
  col.fillStyle = 'rgb(36,33,30)';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(20,20,20)';
  bmp.fillRect(0, 0, S, S);
  rgh.fillStyle = 'rgb(248,248,248)';
  rgh.fillRect(0, 0, S, S);

  for (let i = 0; i < slats; i++) {
    const x0 = i * sw + 4;
    const w = sw - 8;
    const shift = (rand() - 0.5) * 20;
    const r = clampByte(192 + shift);
    const g = clampByte(150 + shift * 0.85);
    const b = clampByte(104 + shift * 0.68);

    // Subtle cylindrical edge shading on each oak slat
    const grad = col.createLinearGradient(x0, 0, x0 + w, 0);
    grad.addColorStop(0, `rgb(${clampByte(r * 0.85)},${clampByte(g * 0.85)},${clampByte(b * 0.85)})`);
    grad.addColorStop(0.2, `rgb(${r},${g},${b})`);
    grad.addColorStop(0.85, `rgb(${clampByte(r * 1.04)},${clampByte(g * 1.04)},${clampByte(b * 1.04)})`);
    grad.addColorStop(1, `rgb(${clampByte(r * 0.78)},${clampByte(g * 0.78)},${clampByte(b * 0.78)})`);
    col.fillStyle = grad;
    col.fillRect(x0, 0, w, S);

    bmp.fillStyle = 'rgb(236,236,236)';
    bmp.fillRect(x0, 0, w, S);
    const rv = clampByte(138 + (rand() - 0.5) * 20);
    rgh.fillStyle = `rgb(${rv},${rv},${rv})`;
    rgh.fillRect(x0, 0, w, S);

    for (let gIdx = 0; gIdx < 8; gIdx++) {
      const gx = x0 + 2 + rand() * (w - 4);
      col.strokeStyle = 'rgba(110,76,44,0.28)';
      col.lineWidth = 0.9;
      col.beginPath();
      col.moveTo(gx, 0);
      col.lineTo(gx, S);
      col.stroke();
    }
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

/** Charentais dressed pale limestone masonry wall. */
function genExposedStoneFinish(spec: FinishSpec): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(6277);

  // Lime-sand mortar background
  col.fillStyle = 'rgb(186,177,160)';
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(65,65,65)';
  bmp.fillRect(0, 0, S, S);
  rgh.fillStyle = 'rgb(242,242,242)';
  rgh.fillRect(0, 0, S, S);

  const courses = 8;
  const ch = S / courses;
  const mortar = 4;

  for (let r = 0; r < courses; r++) {
    const y0 = r * ch + mortar / 2;
    const h = ch - mortar;
    const cols = r % 2 === 0 ? 4 : 5;
    const cw = S / cols;
    const xOff = (r % 2) * (cw * 0.4);
    for (let c = -1; c <= cols; c++) {
      const x0 = c * cw + xOff + mortar / 2;
      const w = cw - mortar;
      const shift = (rand() - 0.5) * 24;
      const sr = clampByte(218 + shift);
      const sg = clampByte(209 + shift * 0.95);
      const sb = clampByte(188 + shift * 0.85);

      col.fillStyle = `rgb(${sr},${sg},${sb})`;
      col.fillRect(x0, y0, w, h);
      bmp.fillStyle = `rgb(${clampByte(205 + shift)},${clampByte(205 + shift)},${clampByte(205 + shift)})`;
      bmp.fillRect(x0, y0, w, h);
      const rv = clampByte(215 + (rand() - 0.5) * 24);
      rgh.fillStyle = `rgb(${rv},${rv},${rv})`;
      rgh.fillRect(x0, y0, w, h);

      // Stone chisel & mineral pitting
      for (let k = 0; k < 20; k++) {
        const px = x0 + rand() * w;
        const py = y0 + rand() * h;
        const d = (rand() - 0.5) * 26;
        col.fillStyle = `rgba(${clampByte(sr + d)},${clampByte(sg + d)},${clampByte(sb + d)},0.25)`;
        col.fillRect(px, py, 3 + rand() * 8, 2 + rand() * 3);
        const bt = clampByte(195 + d * 1.5);
        bmp.fillStyle = `rgba(${bt},${bt},${bt},0.35)`;
        bmp.fillRect(px, py, 3 + rand() * 6, 2 + rand() * 3);
      }
    }
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

/** Kitchen & joinery cabinet fronts (matte/satin lacquer, wood veneer, or shaker). */
function genKitchenFrontFinish(
  spec: FinishSpec,
  seed: number,
  style: 'lacquer' | 'veneer' | 'shaker'
): PbrMaterialMaps {
  const S = 512;
  const [colC, col] = makeCanvas(S);
  const [bmpC, bmp] = makeCanvas(S);
  const [rghC, rgh] = makeCanvas(S);
  const rand = mulberry32(seed);
  const [br, bg, bb] = hexToRgbTuple(spec.swatchHex);

  col.fillStyle = `rgb(${br},${bg},${bb})`;
  col.fillRect(0, 0, S, S);
  bmp.fillStyle = 'rgb(210,210,210)';
  bmp.fillRect(0, 0, S, S);
  const baseRgh = clampByte(spec.roughness * 255);
  rgh.fillStyle = `rgb(${baseRgh},${baseRgh},${baseRgh})`;
  rgh.fillRect(0, 0, S, S);

  if (style === 'veneer') {
    // Book-matched vertical rift-cut veneer grain
    for (let i = 0; i < 120; i++) {
      const gx = rand() * S;
      const d = (rand() - 0.5) * 26;
      col.strokeStyle = `rgba(${clampByte(br + d)},${clampByte(bg + d * 0.88)},${clampByte(bb + d * 0.76)},0.34)`;
      col.lineWidth = 1 + rand() * 2.2;
      col.beginPath();
      col.moveTo(gx, 0);
      col.bezierCurveTo(gx + (rand() - 0.5) * 6, S * 0.33, gx + (rand() - 0.5) * 6, S * 0.66, gx, S);
      col.stroke();

      const bt = d > 0 ? 222 : 188;
      bmp.strokeStyle = `rgba(${bt},${bt},${bt},0.22)`;
      bmp.lineWidth = 1;
      bmp.beginPath();
      bmp.moveTo(gx, 0);
      bmp.lineTo(gx, S);
      bmp.stroke();
    }
  } else {
    // Ultra-fine satin/matte micro-texture
    for (let i = 0; i < 1400; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const d = (rand() - 0.5) * 6;
      col.fillStyle = `rgba(${clampByte(br + d)},${clampByte(bg + d)},${clampByte(bb + d)},0.25)`;
      col.fillRect(x, y, 2, 2);
    }
  }

  // Cabinet door reveal seams (2 doors across tile)
  const doorW = S / 2;
  for (let dIdx = 0; dIdx < 2; dIdx++) {
    const x0 = dIdx * doorW;
    // Outer shadow-gap reveal
    col.strokeStyle = 'rgba(24,22,20,0.48)';
    col.lineWidth = 4;
    col.strokeRect(x0 + 2, 2, doorW - 4, S - 4);
    bmp.strokeStyle = 'rgb(45,45,45)';
    bmp.lineWidth = 5;
    bmp.strokeRect(x0 + 2, 2, doorW - 4, S - 4);
    rgh.strokeStyle = 'rgb(240,240,240)';
    rgh.lineWidth = 4;
    rgh.strokeRect(x0 + 2, 2, doorW - 4, S - 4);

    if (style === 'shaker') {
      // Recessed shaker center panel with beveled inner molding
      const stile = 34;
      const rail = 38;
      const px = x0 + stile;
      const py = rail;
      const pw = doorW - stile * 2;
      const ph = S - rail * 2;

      col.fillStyle = `rgb(${clampByte(br - 8)},${clampByte(bg - 8)},${clampByte(bb - 7)})`;
      col.fillRect(px, py, pw, ph);
      // Top & left inner shadow under stile/rail
      col.fillStyle = 'rgba(85,78,68,0.28)';
      col.fillRect(px, py, pw, 6);
      col.fillRect(px, py, 6, ph);
      // Bottom & right highlight lip
      col.fillStyle = 'rgba(255,255,255,0.45)';
      col.fillRect(px, py + ph - 5, pw, 5);
      col.fillRect(px + pw - 5, py, 5, ph);

      bmp.fillStyle = 'rgb(142,142,142)';
      bmp.fillRect(px, py, pw, ph);
      bmp.strokeStyle = 'rgb(88,88,88)';
      bmp.lineWidth = 5;
      bmp.strokeRect(px, py, pw, ph);
    } else {
      // Modern recessed finger-pull top channel
      col.fillStyle = 'rgba(20,18,16,0.22)';
      col.fillRect(x0 + 10, 10, doorW - 20, 8);
      bmp.fillStyle = 'rgb(95,95,95)';
      bmp.fillRect(x0 + 10, 10, doorW - 20, 8);
    }
  }

  return makeFinishMaps(colC, bmpC, rghC, spec);
}

const finishPbrCache = new Map<string, PbrMaterialMaps>();
const finishSwatchCache = new Map<string, string>();

function buildFinishPbrMaps(spec: FinishSpec): PbrMaterialMaps {
  switch (spec.id) {
    // Floors
    case 'floor-oak-natural':
      return genWoodPlankFinish(spec, 4242, [202, 168, 124], [88, 66, 42], 144);
    case 'floor-oak-herringbone':
      return genHerringboneOakFinish(spec);
    case 'floor-oak-nordic':
      return genWoodPlankFinish(spec, 4288, [224, 212, 192], [156, 144, 126], 178);
    case 'floor-travertine-light':
      return genStoneTileFinish(spec, {
        seed: 5101,
        rows: 5,
        cols: 3,
        runningBond: true,
        baseRgb: [222, 211, 192],
        groutRgb: [168, 159, 144],
        groutPx: 3,
        tileJitter: 16,
        veinStyle: 'travertine',
        roughByte: 174,
      });
    case 'floor-limestone-honed':
      return genStoneTileFinish(spec, {
        seed: 5202,
        rows: 4,
        cols: 4,
        runningBond: false,
        baseRgb: [214, 202, 182],
        groutRgb: [176, 168, 154],
        groutPx: 3,
        tileJitter: 14,
        veinStyle: 'limestone',
        roughByte: 164,
      });
    case 'floor-porcelain-greige':
      return genStoneTileFinish(spec, {
        seed: 5303,
        rows: 3,
        cols: 3,
        runningBond: false,
        baseRgb: [192, 185, 174],
        groutRgb: [158, 152, 144],
        groutPx: 2,
        tileJitter: 8,
        veinStyle: 'porcelain',
        roughByte: 124,
      });
    case 'floor-microcement-polished':
      return genMicrocementFinish(spec);
    case 'floor-terracotta-tomette':
      return genStoneTileFinish(spec, {
        seed: 5505,
        rows: 6,
        cols: 6,
        runningBond: false,
        baseRgb: [184, 104, 72],
        groutRgb: [204, 194, 178],
        groutPx: 4,
        tileJitter: 22,
        veinStyle: 'terracotta',
        roughByte: 184,
      });

    // Walls & Accent Walls
    case 'wall-ral-9010':
      return genWallPaintOrPlasterFinish(spec, 6010, 'matte');
    case 'wall-chalk-white':
      return genWallPaintOrPlasterFinish(spec, 6001, 'matte');
    case 'wall-linen-beige':
      return genWallPaintOrPlasterFinish(spec, 6002, 'matte');
    case 'wall-limewash-sand':
      return genWallPaintOrPlasterFinish(spec, 6003, 'limewash');
    case 'wall-sage-matte':
      return genWallPaintOrPlasterFinish(spec, 6004, 'matte');
    case 'wall-deep-eucalyptus':
      return genWallPaintOrPlasterFinish(spec, 6005, 'matte');
    case 'wall-terracotta-clay':
      return genWallPaintOrPlasterFinish(spec, 6006, 'limewash');
    case 'wall-warm-charcoal':
      return genWallPaintOrPlasterFinish(spec, 6007, 'matte');
    case 'wall-oak-slats':
      return genOakSlatsFinish(spec);
    case 'wall-exposed-stone':
      return genExposedStoneFinish(spec);
    case 'wall-plaster-greige':
      return genWallPaintOrPlasterFinish(spec, 6010, 'plaster');
    case 'wall-tile-zellige-white':
      return genStoneTileFinish(spec, {
        seed: 6101,
        rows: 6,
        cols: 6,
        runningBond: false,
        baseRgb: [236, 232, 224],
        groutRgb: [214, 208, 198],
        groutPx: 3,
        tileJitter: 14,
        veinStyle: 'glaze',
        roughByte: 70,
      });
    case 'wall-tile-subway-white':
      return genStoneTileFinish(spec, {
        seed: 6102,
        rows: 8,
        cols: 4,
        runningBond: true,
        baseRgb: [241, 239, 234],
        groutRgb: [196, 192, 186],
        groutPx: 3,
        tileJitter: 5,
        veinStyle: 'glaze',
        roughByte: 86,
      });
    case 'wall-tile-porcelain-greige':
      return genStoneTileFinish(spec, {
        seed: 6103,
        rows: 4,
        cols: 2,
        runningBond: true,
        baseRgb: [201, 194, 182],
        groutRgb: [170, 164, 154],
        groutPx: 2,
        tileJitter: 6,
        veinStyle: 'porcelain',
        roughByte: 112,
      });

    // Kitchen & Joinery Fronts
    case 'kitchen-matte-cashmere':
      return genKitchenFrontFinish(spec, 7001, 'lacquer');
    case 'kitchen-natural-oak':
      return genKitchenFrontFinish(spec, 7002, 'veneer');
    case 'kitchen-smoked-walnut':
      return genKitchenFrontFinish(spec, 7003, 'veneer');
    case 'kitchen-sage-lacquer':
      return genKitchenFrontFinish(spec, 7004, 'lacquer');
    case 'kitchen-anthracite-matte':
      return genKitchenFrontFinish(spec, 7005, 'lacquer');
    case 'kitchen-white-shaker':
      return genKitchenFrontFinish(spec, 7006, 'shaker');

    default:
      return genWallPaintOrPlasterFinish(spec, 6999, 'matte');
  }
}

/**
 * Lazily generates and caches PBR maps (albedo, bump, roughness) for any finishId
 * in FINISH_CATALOG. Guaranteed at most 1 GPU texture set per unique finishId.
 */
export function getFinishPbrMaps(finishId: string): PbrMaterialMaps | null {
  const existing = finishPbrCache.get(finishId);
  if (existing) return existing;
  const spec = getFinishById(finishId);
  if (!spec || typeof document === 'undefined') return null;
  const created = buildFinishPbrMaps(spec);
  finishPbrCache.set(finishId, created);
  return created;
}

/**
 * Returns a cached 128×128 JPEG swatch preview generated from the procedural albedo canvas.
 */
export function getFinishSwatchDataUrl(finishId: string): string | null {
  const cached = finishSwatchCache.get(finishId);
  if (cached) return cached;
  const maps = getFinishPbrMaps(finishId);
  if (!maps || typeof document === 'undefined') return null;
  const src = maps.map.image as HTMLCanvasElement | undefined;
  if (!src) return null;
  const [thumb, ctx] = makeCanvas(128);
  ctx.drawImage(src, 0, 0, 128, 128);
  const url = thumb.toDataURL('image/jpeg', 0.85);
  finishSwatchCache.set(finishId, url);
  return url;
}

/** Cleanly disposes all cached finish GPU textures (useful for tests or teardown). */
export function disposeFinishTextureCache(): void {
  for (const maps of finishPbrCache.values()) {
    maps.map.dispose();
    maps.bumpMap?.dispose();
    maps.roughnessMap?.dispose();
  }
  finishPbrCache.clear();
  finishSwatchCache.clear();
}

