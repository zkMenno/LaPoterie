import SunCalc from 'suncalc';
import type { HouseMeta, HouseOpening, InteriorWallSpec, PlacedItem } from '../types';

export interface FloorplanSvgOptions {
  /** Pixels per meter in SVG coordinate space (default 52) */
  scalePxPerM?: number;
  /** Show 1m background architectural grid (default true) */
  showGrid?: boolean;
  /** Show placed furniture items (default true) */
  showFurniture?: boolean;
  /** Show room name & area labels (default true) */
  showRoomLabels?: boolean;
  /** Optional subtitle printed in the title block */
  subtitle?: string;
}

interface WallSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  thickness: number;
}

function escXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

function roomFillColor(roomId: string, roomName: string): string {
  const key = `${roomId} ${roomName}`.toLowerCase();
  if (key.includes('terrasse') || key.includes('terrace')) return '#f5efe6';
  if (key.includes('atelier') || key.includes('local') || key.includes('buanderie')) return '#f1f5f9';
  if (key.includes('sde') || key.includes('eau') || key.includes('wc')) return '#ecfeff';
  if (key.includes('chambre') || key.includes('suite') || key.includes('dressing')) return '#fefce8';
  if (key.includes('bureau')) return '#f0fdf4';
  return '#fafaf9';
}

function splitWallByGaps(
  axis: 'x' | 'z',
  fixedCoord: number,
  minC: number,
  maxC: number,
  thickness: number,
  gaps: Array<{ offset: number; width: number }>
): WallSegment[] {
  const sorted = [...gaps].sort((a, b) => a.offset - b.offset);
  const out: WallSegment[] = [];
  let cursor = minC;

  const pushSpan = (c0: number, c1: number) => {
    if (c1 - c0 < 0.03) return;
    if (axis === 'x') {
      out.push({ x1: c0, z1: fixedCoord, x2: c1, z2: fixedCoord, thickness });
    } else {
      out.push({ x1: fixedCoord, z1: c0, x2: fixedCoord, z2: c1, thickness });
    }
  };

  for (const g of sorted) {
    const g0 = Math.max(minC, g.offset - g.width / 2);
    const g1 = Math.min(maxC, g.offset + g.width / 2);
    if (g0 > cursor) pushSpan(cursor, g0);
    cursor = Math.max(cursor, g1);
  }
  if (cursor < maxC) pushSpan(cursor, maxC);
  return out;
}

function getExteriorWallsAndBounds(house: HouseMeta): {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  extSegments: WallSegment[];
  openingsWithCoords: Array<{
    opening: HouseOpening;
    axis: 'x' | 'z';
    fixedCoord: number;
    wallThickness: number;
    swingSign: 1 | -1;
  }>;
  terraceRects: Array<{ minX: number; minZ: number; maxX: number; maxZ: number; label: string }>;
  poolRect?: { minX: number; minZ: number; maxX: number; maxZ: number };
  dimBox: { minX: number; maxX: number; minZ: number; maxZ: number };
} {
  const d = house.dimensions;
  const T = d?.wallThickness ?? 0.32;
  const ops = house.openings ?? [];
  const extSegments: WallSegment[] = [];
  const openingsWithCoords: Array<{
    opening: HouseOpening;
    axis: 'x' | 'z';
    fixedCoord: number;
    wallThickness: number;
    swingSign: 1 | -1;
  }> = [];
  const terraceRects: Array<{ minX: number; minZ: number; maxX: number; maxZ: number; label: string }> = [];
  let poolRect: { minX: number; minZ: number; maxX: number; maxZ: number } | undefined;

  const byWall = (w: HouseOpening['wall']) => ops.filter((o) => o.wall === w);

  let minX = -10;
  let maxX = 10;
  let minZ = -8;
  let maxZ = 8;
  let dimBox = { minX: -5, maxX: 5, minZ: -7, maxZ: 7 };

  if (house.id === 9) {
    const W = d?.mainWidth ?? 9.79;
    const D = d?.mainDepth ?? 14.24;
    const at = d?.atelier ?? { width: 6.68, depth: 5.05, offsetZ: -4.595, eaveHeight: 2.75, ridgeHeight: 3.85 };
    const ter = d?.terrace ?? { width: 3.3, depth: 6.6, offsetZ: -3.82, roofHeight: 2.75 };

    const eastX = W / 2 - T / 2;
    const westX = -W / 2 + T / 2;
    const northZ = -D / 2 + T / 2;
    const southZ = D / 2 - T / 2;

    const eastOps = byWall('east');
    const westOps = byWall('west');
    const northOps = byWall('north');
    const southOps = byWall('south');

    extSegments.push(
      ...splitWallByGaps('z', eastX, -D / 2, D / 2, T, eastOps),
      ...splitWallByGaps('z', westX, -D / 2, D / 2, T, westOps),
      ...splitWallByGaps('x', northZ, -W / 2, W / 2, T, northOps),
      ...splitWallByGaps('x', southZ, -W / 2, W / 2, T, southOps)
    );

    for (const o of eastOps) openingsWithCoords.push({ opening: o, axis: 'z', fixedCoord: eastX, wallThickness: T, swingSign: -1 });
    for (const o of westOps) openingsWithCoords.push({ opening: o, axis: 'z', fixedCoord: westX, wallThickness: T, swingSign: 1 });
    for (const o of northOps) openingsWithCoords.push({ opening: o, axis: 'x', fixedCoord: northZ, wallThickness: T, swingSign: 1 });
    for (const o of southOps) openingsWithCoords.push({ opening: o, axis: 'x', fixedCoord: southZ, wallThickness: T, swingSign: -1 });

    // Atelier wing
    const ax = -W / 2 - at.width / 2;
    const az = at.offsetZ;
    const atMinX = ax - at.width / 2;
    const atMaxX = ax + at.width / 2;
    const atMinZ = az - at.depth / 2;
    const atMaxZ = az + at.depth / 2;
    extSegments.push(
      ...splitWallByGaps('x', atMinZ + T / 2, atMinX, atMaxX, T, []),
      ...splitWallByGaps('z', atMinX + T / 2, atMinZ, atMaxZ, T, []),
      ...splitWallByGaps('x', atMaxZ - T / 2, atMinX, atMaxX, T, [{ offset: ax, width: 2.8 }])
    );
    openingsWithCoords.push({
      opening: { wall: 'south', offset: ax, width: 2.8, sill: 0, height: 2.15, kind: 'door' },
      axis: 'x',
      fixedCoord: atMaxZ - T / 2,
      wallThickness: T,
      swingSign: -1,
    });

    // Covered wood terrace
    terraceRects.push({
      minX: W / 2,
      maxX: W / 2 + ter.width,
      minZ: ter.offsetZ - ter.depth / 2,
      maxZ: ter.offsetZ + ter.depth / 2,
      label: 'Terrasse bois',
    });

    minX = atMinX;
    maxX = W / 2 + ter.width;
    minZ = -D / 2;
    maxZ = D / 2;
    dimBox = { minX, maxX, minZ, maxZ };
  } else {
    const TW = d?.totalWidth ?? 23.68;
    const TD = d?.totalDepth ?? 15.98;
    const extMinX = -TW / 2 + 1.5;
    const extMaxX = TW / 2 - 1.5;
    const southStepX = extMinX + 8.48;
    const northStepX = extMaxX - 5.08;
    const southMainZ = TD / 2 - 3.6;
    const southBayZ = TD / 2 - 1.5;
    const northMainZ = -TD / 2 + 3.1;
    const northTechZ = -TD / 2 + 1.5;

    const eastOps = byWall('east');
    const westOps = byWall('west');
    const northOps = byWall('north');
    const southOps = byWall('south');
    const southBayOps = southOps.filter((o) => o.offset < southStepX);
    const southMainOps = southOps.filter((o) => o.offset >= southStepX);
    const northMainOps = northOps.filter((o) => o.offset < northStepX);
    const northTechOps = northOps.filter((o) => o.offset >= northStepX);

    extSegments.push(
      ...splitWallByGaps('x', southBayZ - T / 2, extMinX, southStepX, T, southBayOps),
      ...splitWallByGaps('x', southMainZ - T / 2, southStepX - T, extMaxX, T, southMainOps),
      ...splitWallByGaps('z', southStepX - T / 2, southMainZ - T, southBayZ, T, []),
      ...splitWallByGaps('x', northMainZ + T / 2, extMinX, northStepX + T, T, northMainOps),
      ...splitWallByGaps('x', northTechZ + T / 2, northStepX, extMaxX, T, northTechOps),
      ...splitWallByGaps('z', northStepX + T / 2, northTechZ, northMainZ + T, T, []),
      ...splitWallByGaps('z', extMinX + T / 2, northMainZ, southBayZ, T, westOps),
      ...splitWallByGaps('z', extMaxX - T / 2, northTechZ, southMainZ, T, eastOps)
    );

    for (const o of eastOps) openingsWithCoords.push({ opening: o, axis: 'z', fixedCoord: extMaxX - T / 2, wallThickness: T, swingSign: -1 });
    for (const o of westOps) openingsWithCoords.push({ opening: o, axis: 'z', fixedCoord: extMinX + T / 2, wallThickness: T, swingSign: 1 });
    for (const o of northMainOps) openingsWithCoords.push({ opening: o, axis: 'x', fixedCoord: northMainZ + T / 2, wallThickness: T, swingSign: 1 });
    for (const o of northTechOps) openingsWithCoords.push({ opening: o, axis: 'x', fixedCoord: northTechZ + T / 2, wallThickness: T, swingSign: 1 });
    for (const o of southBayOps) openingsWithCoords.push({ opening: o, axis: 'x', fixedCoord: southBayZ - T / 2, wallThickness: T, swingSign: -1 });
    for (const o of southMainOps) openingsWithCoords.push({ opening: o, axis: 'x', fixedCoord: southMainZ - T / 2, wallThickness: T, swingSign: -1 });

    // Wrap-around covered terrace
    terraceRects.push({
      minX: -TW / 2,
      maxX: TW / 2,
      minZ: -TD / 2,
      maxZ: TD / 2,
      label: 'Terrasse couverte',
    });

    // Pool deck & recessed swimming pool (south of House 11)
    terraceRects.push({
      minX: -4.2,
      maxX: 7.2,
      minZ: TD / 2,
      maxZ: 14.0,
      label: 'Plage piscine',
    });
    poolRect = { minX: -2.8, maxX: 5.8, minZ: 8.9, maxZ: 12.9 };

    minX = -TW / 2;
    maxX = TW / 2;
    minZ = -TD / 2;
    maxZ = 14.0;
    dimBox = { minX: -TW / 2, maxX: TW / 2, minZ: -TD / 2, maxZ: TD / 2 };
  }

  return {
    bounds: { minX, maxX, minZ, maxZ },
    extSegments,
    openingsWithCoords,
    terraceRects,
    poolRect,
    dimBox,
  };
}

function renderOpeningSvg(
  op: HouseOpening,
  axis: 'x' | 'z',
  fixedCoord: number,
  wallThickness: number,
  swingSign: 1 | -1,
  toX: (mx: number) => number,
  toY: (mz: number) => number,
  s: number
): string {
  const halfW = op.width / 2;
  const tPx = Math.max(3, wallThickness * s);

  if (op.kind === 'window') {
    if (axis === 'x') {
      const x1 = toX(op.offset - halfW);
      const x2 = toX(op.offset + halfW);
      const y = toY(fixedCoord);
      return `<g class="opening-window">
        <rect x="${fmt(x1)}" y="${fmt(y - tPx / 2)}" width="${fmt(x2 - x1)}" height="${fmt(tPx)}" fill="#ffffff" stroke="#1c1917" stroke-width="1" />
        <line x1="${fmt(x1)}" y1="${fmt(y - 1.5)}" x2="${fmt(x2)}" y2="${fmt(y - 1.5)}" stroke="#0284c7" stroke-width="1.3" />
        <line x1="${fmt(x1)}" y1="${fmt(y + 1.5)}" x2="${fmt(x2)}" y2="${fmt(y + 1.5)}" stroke="#0284c7" stroke-width="1.3" />
      </g>`;
    }
    const x = toX(fixedCoord);
    const y1 = toY(op.offset - halfW);
    const y2 = toY(op.offset + halfW);
    return `<g class="opening-window">
      <rect x="${fmt(x - tPx / 2)}" y="${fmt(y1)}" width="${fmt(tPx)}" height="${fmt(y2 - y1)}" fill="#ffffff" stroke="#1c1917" stroke-width="1" />
      <line x1="${fmt(x - 1.5)}" y1="${fmt(y1)}" x2="${fmt(x - 1.5)}" y2="${fmt(y2)}" stroke="#0284c7" stroke-width="1.3" />
      <line x1="${fmt(x + 1.5)}" y1="${fmt(y1)}" x2="${fmt(x + 1.5)}" y2="${fmt(y2)}" stroke="#0284c7" stroke-width="1.3" />
    </g>`;
  }

  if (op.kind === 'slider') {
    if (axis === 'x') {
      const x1 = toX(op.offset - halfW);
      const x2 = toX(op.offset + halfW);
      const xm = (x1 + x2) / 2;
      const y = toY(fixedCoord);
      return `<g class="opening-slider">
        <rect x="${fmt(x1)}" y="${fmt(y - tPx / 2)}" width="${fmt(x2 - x1)}" height="${fmt(tPx)}" fill="#f0f9ff" stroke="#0369a1" stroke-width="0.9" />
        <line x1="${fmt(x1)}" y1="${fmt(y - 2)}" x2="${fmt(xm + 6)}" y2="${fmt(y - 2)}" stroke="#0369a1" stroke-width="1.8" />
        <line x1="${fmt(xm - 6)}" y1="${fmt(y + 2)}" x2="${fmt(x2)}" y2="${fmt(y + 2)}" stroke="#0369a1" stroke-width="1.8" />
      </g>`;
    }
    const x = toX(fixedCoord);
    const y1 = toY(op.offset - halfW);
    const y2 = toY(op.offset + halfW);
    const ym = (y1 + y2) / 2;
    return `<g class="opening-slider">
      <rect x="${fmt(x - tPx / 2)}" y="${fmt(y1)}" width="${fmt(tPx)}" height="${fmt(y2 - y1)}" fill="#f0f9ff" stroke="#0369a1" stroke-width="0.9" />
      <line x1="${fmt(x - 2)}" y1="${fmt(y1)}" x2="${fmt(x - 2)}" y2="${fmt(ym + 6)}" stroke="#0369a1" stroke-width="1.8" />
      <line x1="${fmt(x + 2)}" y1="${fmt(ym - 6)}" x2="${fmt(x + 2)}" y2="${fmt(y2)}" stroke="#0369a1" stroke-width="1.8" />
    </g>`;
  }

  if (op.doorType === 'front-tierce' && op.width >= 1.5) {
    const sideW = Math.min(0.4, (op.width - 0.9) / 2);
    const doorW = op.width - 2 * sideW;
    const r = doorW * s;
    if (axis === 'z') {
      const x = toX(fixedCoord);
      const yOuter0 = toY(op.offset - halfW);
      const yDoor0 = toY(op.offset - halfW + sideW);
      const yDoor1 = toY(op.offset + halfW - sideW);
      const yOuter1 = toY(op.offset + halfW);
      const swingX = x + swingSign * r;
      const sweep = swingSign > 0 ? 0 : 1;
      return `<g class="opening-door opening-tierce">
        <rect x="${fmt(x - tPx / 2)}" y="${fmt(yOuter0)}" width="${fmt(tPx)}" height="${fmt(yDoor0 - yOuter0)}" fill="#ffffff" stroke="#7b1c24" stroke-width="1.2" />
        <line x1="${fmt(x)}" y1="${fmt(yOuter0)}" x2="${fmt(x)}" y2="${fmt(yDoor0)}" stroke="#0284c7" stroke-width="1.5" />
        <rect x="${fmt(x - tPx / 2)}" y="${fmt(yDoor1)}" width="${fmt(tPx)}" height="${fmt(yOuter1 - yDoor1)}" fill="#ffffff" stroke="#7b1c24" stroke-width="1.2" />
        <line x1="${fmt(x)}" y1="${fmt(yDoor1)}" x2="${fmt(x)}" y2="${fmt(yOuter1)}" stroke="#0284c7" stroke-width="1.5" />
        <line x1="${fmt(x)}" y1="${fmt(yDoor0)}" x2="${fmt(swingX)}" y2="${fmt(yDoor0)}" stroke="#7b1c24" stroke-width="2" />
        <path d="M ${fmt(swingX)} ${fmt(yDoor0)} A ${fmt(r)} ${fmt(r)} 0 0 ${sweep} ${fmt(x)} ${fmt(yDoor1)}" fill="none" stroke="#7b1c24" stroke-width="1" stroke-dasharray="3,2" />
        <line x1="${fmt(x)}" y1="${fmt(yDoor0)}" x2="${fmt(x)}" y2="${fmt(yDoor1)}" stroke="#d6d3d1" stroke-width="1" stroke-dasharray="2,2" />
      </g>`;
    }
  }

  // Door / entry with quarter-circle swing arc
  const r = Math.min(op.width, 1.35) * s;
  if (axis === 'x') {
    const hingeX = toX(op.offset - halfW);
    const latchX = toX(op.offset + halfW);
    const y = toY(fixedCoord);
    const swingY = y + swingSign * r;
    const sweep = swingSign > 0 ? 1 : 0;
    return `<g class="opening-door">
      <line x1="${fmt(hingeX)}" y1="${fmt(y)}" x2="${fmt(hingeX)}" y2="${fmt(swingY)}" stroke="#78350f" stroke-width="1.8" />
      <path d="M ${fmt(hingeX)} ${fmt(swingY)} A ${fmt(r)} ${fmt(r)} 0 0 ${sweep} ${fmt(hingeX + r)} ${fmt(y)}" fill="none" stroke="#92400e" stroke-width="1" stroke-dasharray="3,2" />
      <line x1="${fmt(hingeX)}" y1="${fmt(y)}" x2="${fmt(latchX)}" y2="${fmt(y)}" stroke="#d6d3d1" stroke-width="1" stroke-dasharray="2,2" />
    </g>`;
  }
  const x = toX(fixedCoord);
  const hingeY = toY(op.offset - halfW);
  const latchY = toY(op.offset + halfW);
  const swingX = x + swingSign * r;
  const sweep = swingSign > 0 ? 0 : 1;
  return `<g class="opening-door">
    <line x1="${fmt(x)}" y1="${fmt(hingeY)}" x2="${fmt(swingX)}" y2="${fmt(hingeY)}" stroke="#78350f" stroke-width="1.8" />
    <path d="M ${fmt(swingX)} ${fmt(hingeY)} A ${fmt(r)} ${fmt(r)} 0 0 ${sweep} ${fmt(x)} ${fmt(hingeY + r)}" fill="none" stroke="#92400e" stroke-width="1" stroke-dasharray="3,2" />
    <line x1="${fmt(x)}" y1="${fmt(hingeY)}" x2="${fmt(x)}" y2="${fmt(latchY)}" stroke="#d6d3d1" stroke-width="1" stroke-dasharray="2,2" />
  </g>`;
}

function renderFurnitureSvg(
  item: PlacedItem,
  toX: (mx: number) => number,
  toY: (mz: number) => number,
  s: number
): string {
  const cx = toX(item.x);
  const cy = toY(item.z);
  const wPx = Math.max(8, (item.widthCm / 100) * s);
  const dPx = Math.max(8, (item.depthCm / 100) * s);
  const rotDeg = (-item.rotationY * 180) / Math.PI;
  const fill = /^#[0-9a-fA-F]{3,8}$/.test(item.color) ? item.color : '#c8b8a6';
  const shape = (item.shape || 'box').toLowerCase();
  const isCeiling = item.mountType === 'ceiling';
  const isRug = shape === 'rug' || item.category.toLowerCase().includes('rug') || item.isPlanar;

  const shortLabel =
    item.name.length > 18 ? `${item.name.slice(0, 17).trim()}…` : item.name;
  const fontSize = Math.max(6.5, Math.min(9.5, Math.min(wPx / 7.5, dPx / 2.2)));

  let bodySvg = '';
  if (isCeiling) {
    const r = Math.max(6, Math.min(wPx, dPx) / 2);
    bodySvg = `
      <circle cx="0" cy="0" r="${fmt(r)}" fill="none" stroke="#d97706" stroke-width="1.3" stroke-dasharray="3,2" />
      <line x1="${fmt(-r * 0.6)}" y1="0" x2="${fmt(r * 0.6)}" y2="0" stroke="#d97706" stroke-width="1" />
      <line x1="0" y1="${fmt(-r * 0.6)}" x2="0" y2="${fmt(r * 0.6)}" stroke="#d97706" stroke-width="1" />
    `;
  } else if (shape === 'round' || shape === 'cylinder' || shape === 'circle' || shape === 'plant') {
    const rx = wPx / 2;
    const ry = dPx / 2;
    bodySvg = `<ellipse cx="0" cy="0" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="${fill}" fill-opacity="0.72" stroke="#292524" stroke-width="1.1" />`;
  } else if (shape === 'bed') {
    const pillowW = wPx * 0.36;
    const pillowH = Math.min(dPx * 0.22, 14);
    bodySvg = `
      <rect x="${fmt(-wPx / 2)}" y="${fmt(-dPx / 2)}" width="${fmt(wPx)}" height="${fmt(dPx)}" rx="2" fill="${fill}" fill-opacity="0.65" stroke="#292524" stroke-width="1.2" />
      <rect x="${fmt(-wPx / 2 + wPx * 0.08)}" y="${fmt(-dPx / 2 + 3)}" width="${fmt(pillowW)}" height="${fmt(pillowH)}" rx="2" fill="#ffffff" stroke="#57534e" stroke-width="0.8" />
      <rect x="${fmt(wPx / 2 - wPx * 0.08 - pillowW)}" y="${fmt(-dPx / 2 + 3)}" width="${fmt(pillowW)}" height="${fmt(pillowH)}" rx="2" fill="#ffffff" stroke="#57534e" stroke-width="0.8" />
      <line x1="${fmt(-wPx / 2)}" y1="${fmt(-dPx / 2 + pillowH + 6)}" x2="${fmt(wPx / 2)}" y2="${fmt(-dPx / 2 + pillowH + 6)}" stroke="#57534e" stroke-width="0.8" />
    `;
  } else if (shape === 'sofa' || shape === 'couch' || shape === 'armchair') {
    const backH = Math.max(4, dPx * 0.24);
    bodySvg = `
      <rect x="${fmt(-wPx / 2)}" y="${fmt(-dPx / 2)}" width="${fmt(wPx)}" height="${fmt(dPx)}" rx="3" fill="${fill}" fill-opacity="0.75" stroke="#292524" stroke-width="1.2" />
      <rect x="${fmt(-wPx / 2)}" y="${fmt(-dPx / 2)}" width="${fmt(wPx)}" height="${fmt(backH)}" rx="2" fill="#44403c" fill-opacity="0.22" stroke="#292524" stroke-width="0.9" />
    `;
  } else if (isRug) {
    bodySvg = `<rect x="${fmt(-wPx / 2)}" y="${fmt(-dPx / 2)}" width="${fmt(wPx)}" height="${fmt(dPx)}" rx="1" fill="${fill}" fill-opacity="0.28" stroke="#78716c" stroke-width="1" stroke-dasharray="4,2" />`;
  } else {
    bodySvg = `<rect x="${fmt(-wPx / 2)}" y="${fmt(-dPx / 2)}" width="${fmt(wPx)}" height="${fmt(dPx)}" rx="1.5" fill="${fill}" fill-opacity="0.72" stroke="#292524" stroke-width="1.1" />`;
  }

  const labelSvg = !isRug
    ? `<text x="0" y="${fmt(isCeiling ? Math.max(10, dPx / 2 + 8) : 2.5)}" text-anchor="middle" font-size="${fmt(fontSize)}" font-weight="600" fill="#1c1917" paint-order="stroke" stroke="#ffffff" stroke-width="2" stroke-linejoin="round">${escXml(shortLabel)}</text>`
    : '';

  return `<g class="furniture-item" data-item-id="${item.id}" transform="translate(${fmt(cx)}, ${fmt(cy)}) rotate(${fmt(rotDeg)})">
    ${bodySvg}
    ${labelSvg}
  </g>`;
}

/**
 * Generate a clean, high-resolution, standalone vector SVG 2D Furnished Floor Plan
 * for House 9 or House 11 directly from house JSON metadata and live placed_items.
 */
export function generateFloorplanSvg(
  house: HouseMeta,
  items: PlacedItem[],
  options: FloorplanSvgOptions = {}
): string {
  const s = options.scalePxPerM ?? 50;
  const showGrid = options.showGrid ?? true;
  const showFurniture = options.showFurniture ?? true;
  const showRoomLabels = options.showRoomLabels ?? true;

  const houseItems = items.filter((it) => it.homeId === house.id);
  const { bounds, extSegments, openingsWithCoords, terraceRects, poolRect, dimBox } =
    getExteriorWallsAndBounds(house);

  const marginLeftM = 2.4;
  const marginRightM = 2.4;
  const marginTopM = 2.6;
  const marginBottomM = 3.2;

  const worldMinX = bounds.minX - marginLeftM;
  const worldMaxX = bounds.maxX + marginRightM;
  const worldMinZ = bounds.minZ - marginTopM;
  const worldMaxZ = bounds.maxZ + marginBottomM;

  const svgW = Math.round((worldMaxX - worldMinX) * s);
  const svgH = Math.round((worldMaxZ - worldMinZ) * s);

  const toX = (mx: number) => (mx - worldMinX) * s;
  const toY = (mz: number) => (mz - worldMinZ) * s;

  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" font-family="Inter, system-ui, -apple-system, sans-serif">`
  );
  parts.push(`<rect x="0" y="0" width="${svgW}" height="${svgH}" fill="#ffffff" />`);

  // 1m Architectural Grid
  if (showGrid) {
    const gridLines: string[] = [];
    for (let x = Math.ceil(worldMinX); x <= Math.floor(worldMaxX); x++) {
      const px = toX(x);
      gridLines.push(`<line x1="${fmt(px)}" y1="0" x2="${fmt(px)}" y2="${svgH}" />`);
    }
    for (let z = Math.ceil(worldMinZ); z <= Math.floor(worldMaxZ); z++) {
      const py = toY(z);
      gridLines.push(`<line x1="0" y1="${fmt(py)}" x2="${svgW}" y2="${fmt(py)}" />`);
    }
    parts.push(`<g class="grid" stroke="#f5f5f4" stroke-width="1">${gridLines.join('')}</g>`);
  }

  // Terraces & Swimming Pool
  const terraceSvg = terraceRects
    .map((tr) => {
      const x = toX(tr.minX);
      const y = toY(tr.minZ);
      const w = (tr.maxX - tr.minX) * s;
      const h = (tr.maxZ - tr.minZ) * s;
      return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="#f5efe6" stroke="#d6c7b2" stroke-width="1.2" stroke-dasharray="6,3" />`;
    })
    .join('\n');
  parts.push(`<g class="terraces">${terraceSvg}</g>`);

  if (poolRect) {
    const x = toX(poolRect.minX);
    const y = toY(poolRect.minZ);
    const w = (poolRect.maxX - poolRect.minX) * s;
    const h = (poolRect.maxZ - poolRect.minZ) * s;
    parts.push(`<g class="pool">
      <rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="4" fill="#bae6fd" stroke="#0284c7" stroke-width="2" />
      <text x="${fmt(x + w / 2)}" y="${fmt(y + h / 2 + 4)}" text-anchor="middle" font-size="11" font-weight="600" fill="#0369a1">Piscine (${fmt(poolRect.maxX - poolRect.minX)}×${fmt(poolRect.maxZ - poolRect.minZ)} m)</text>
    </g>`);
  }

  // Room fills (skip House 11 full-footprint terrasse so it doesn't paint over interior rooms)
  const roomFills = house.rooms
    .filter((r) => !(house.id === 11 && r.id === 'terrasse'))
    .map((r) => {
      const [rMinX, rMinZ, rMaxX, rMaxZ] = r.bounds;
      const x = toX(rMinX);
      const y = toY(rMinZ);
      const w = (rMaxX - rMinX) * s;
      const h = (rMaxZ - rMinZ) * s;
      return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${roomFillColor(r.id, r.name)}" stroke="#e7e5e4" stroke-width="0.7" />`;
    })
    .join('\n');
  parts.push(`<g class="rooms">${roomFills}</g>`);

  // Furniture — rugs first, then floor/wall items, then ceiling items on top
  if (showFurniture && houseItems.length > 0) {
    const ordered = [...houseItems].sort((a, b) => {
      const rank = (it: PlacedItem) =>
        it.isPlanar || it.shape === 'rug' ? 0 : it.mountType === 'ceiling' ? 2 : 1;
      return rank(a) - rank(b);
    });
    parts.push(
      `<g class="furniture">${ordered.map((it) => renderFurnitureSvg(it, toX, toY, s)).join('\n')}</g>`
    );
  }

  // Interior partition walls & doors
  const intWalls: InteriorWallSpec[] = house.interiorWalls ?? [];
  const intWallParts: string[] = [];
  for (const w of intWalls) {
    const segs = splitWallByGaps(w.axis, w.fixedCoord, w.minC, w.maxC, w.thickness, w.doors ?? []);
    for (const seg of segs) {
      intWallParts.push(
        `<line x1="${fmt(toX(seg.x1))}" y1="${fmt(toY(seg.z1))}" x2="${fmt(toX(seg.x2))}" y2="${fmt(toY(seg.z2))}" stroke="#44403c" stroke-width="${fmt(Math.max(2.2, seg.thickness * s))}" stroke-linecap="square" />`
      );
    }
    for (const door of w.doors ?? []) {
      intWallParts.push(
        renderOpeningSvg(
          { wall: 'north', offset: door.offset, width: door.width, sill: 0, height: 2.04, kind: 'door' },
          w.axis,
          w.fixedCoord,
          w.thickness,
          1,
          toX,
          toY,
          s
        )
      );
    }
  }
  parts.push(`<g class="interior-walls">${intWallParts.join('\n')}</g>`);

  // Exterior walls (heavy architectural poché)
  const extWallParts = extSegments.map(
    (seg) =>
      `<line x1="${fmt(toX(seg.x1))}" y1="${fmt(toY(seg.z1))}" x2="${fmt(toX(seg.x2))}" y2="${fmt(toY(seg.z2))}" stroke="#1c1917" stroke-width="${fmt(Math.max(5, seg.thickness * s))}" stroke-linecap="square" />`
  );
  parts.push(`<g class="exterior-walls">${extWallParts.join('\n')}</g>`);

  // Exterior openings (windows, sliders, doors)
  const openingsSvg = openingsWithCoords
    .map((o) =>
      renderOpeningSvg(o.opening, o.axis, o.fixedCoord, o.wallThickness, o.swingSign, toX, toY, s)
    )
    .join('\n');
  parts.push(`<g class="exterior-openings">${openingsSvg}</g>`);

  // Room labels & m² areas
  if (showRoomLabels) {
    const labelParts = house.rooms.map((r) => {
      let cxM = (r.bounds[0] + r.bounds[2]) / 2;
      let czM = (r.bounds[1] + r.bounds[3]) / 2;
      if (house.id === 11 && r.id === 'terrasse') {
        cxM = 1.5;
        czM = 6.2;
      } else if (house.id === 11 && r.id === 'local-tech') {
        czM = -5.4;
      }
      const x = toX(cxM);
      const y = toY(czM);
      return `<g class="room-label" transform="translate(${fmt(x)}, ${fmt(y)})">
        <text x="0" y="-2" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1c1917" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">${escXml(r.name)}</text>
        <text x="0" y="10" text-anchor="middle" font-size="9" font-weight="500" fill="#57534e" paint-order="stroke" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="round">${r.areaM2} m²</text>
      </g>`;
    });
    parts.push(`<g class="room-labels">${labelParts.join('\n')}</g>`);
  }

  // Overall Exterior Dimension Lines (Width top, Depth left)
  const totalW = dimBox.maxX - dimBox.minX;
  const totalD = dimBox.maxZ - dimBox.minZ;
  const dimTopY = toY(dimBox.minZ) - 28;
  const dimLeftX = toX(dimBox.minX) - 28;
  parts.push(`<g class="dimensions" stroke="#57534e" stroke-width="1" fill="#44403c" font-size="10" font-weight="600">
    <line x1="${fmt(toX(dimBox.minX))}" y1="${fmt(dimTopY)}" x2="${fmt(toX(dimBox.maxX))}" y2="${fmt(dimTopY)}" />
    <line x1="${fmt(toX(dimBox.minX))}" y1="${fmt(dimTopY - 5)}" x2="${fmt(toX(dimBox.minX))}" y2="${fmt(dimTopY + 5)}" />
    <line x1="${fmt(toX(dimBox.maxX))}" y1="${fmt(dimTopY - 5)}" x2="${fmt(toX(dimBox.maxX))}" y2="${fmt(dimTopY + 5)}" />
    <text x="${fmt((toX(dimBox.minX) + toX(dimBox.maxX)) / 2)}" y="${fmt(dimTopY - 6)}" text-anchor="middle" stroke="none">${totalW.toFixed(2)} m</text>

    <line x1="${fmt(dimLeftX)}" y1="${fmt(toY(dimBox.minZ))}" x2="${fmt(dimLeftX)}" y2="${fmt(toY(dimBox.maxZ))}" />
    <line x1="${fmt(dimLeftX - 5)}" y1="${fmt(toY(dimBox.minZ))}" x2="${fmt(dimLeftX + 5)}" y2="${fmt(toY(dimBox.minZ))}" />
    <line x1="${fmt(dimLeftX - 5)}" y1="${fmt(toY(dimBox.maxZ))}" x2="${fmt(dimLeftX + 5)}" y2="${fmt(toY(dimBox.maxZ))}" />
    <text x="${fmt(dimLeftX - 8)}" y="${fmt((toY(dimBox.minZ) + toY(dimBox.maxZ)) / 2)}" text-anchor="middle" stroke="none" transform="rotate(-90, ${fmt(dimLeftX - 8)}, ${fmt((toY(dimBox.minZ) + toY(dimBox.maxZ)) / 2)})">${totalD.toFixed(2)} m</text>
  </g>`);

  // North Arrow (top-right corner, rotated to true world North relative to house local plan)
  const northCx = svgW - 52;
  const northCy = 52;
  const northRotDeg = house.placement.rotationDeg;
  parts.push(`<g class="north-arrow" transform="translate(${northCx}, ${northCy})">
    <circle cx="0" cy="0" r="24" fill="#ffffff" stroke="#d6d3d1" stroke-width="1.2" />
    <g transform="rotate(${fmt(northRotDeg)})">
      <polygon points="0,-18 6,6 0,1 -6,6" fill="#1c1917" />
      <polygon points="0,-18 6,6 0,1" fill="#059669" />
      <text x="0" y="-20" text-anchor="middle" font-size="9" font-weight="800" fill="#059669">N</text>
    </g>
  </g>`);

  // Scale Bar (0–5m, bottom-left corner)
  const sbX = 28;
  const sbY = svgH - 42;
  const segRects: string[] = [];
  for (let i = 0; i < 5; i++) {
    segRects.push(
      `<rect x="${fmt(sbX + i * s)}" y="${sbY}" width="${fmt(s)}" height="8" fill="${i % 2 === 0 ? '#1c1917' : '#ffffff'}" stroke="#1c1917" stroke-width="1" />`
    );
  }
  const sbTicks = [0, 1, 2, 3, 4, 5]
    .map(
      (m) =>
        `<text x="${fmt(sbX + m * s)}" y="${sbY + 21}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#44403c">${m}${m === 5 ? ' m' : ''}</text>`
    )
    .join('');
  parts.push(`<g class="scale-bar">
    <text x="${sbX}" y="${sbY - 5}" font-size="9" font-weight="700" fill="#57534e" letter-spacing="0.06em">SCALE 0–5m</text>
    ${segRects.join('')}
    ${sbTicks}
  </g>`);

  // Title Block (bottom-right corner)
  const tbW = 290;
  const tbH = 54;
  const tbX = svgW - tbW - 22;
  const tbY = svgH - tbH - 18;
  const subtitle =
    options.subtitle ??
    `Habitable ${house.habitableAreaM2} m² · Annex ${house.annexAreaM2} m² · ${houseItems.length} item${houseItems.length === 1 ? '' : 's'}`;
  parts.push(`<g class="title-block">
    <rect x="${tbX}" y="${tbY}" width="${tbW}" height="${tbH}" rx="6" fill="#fafaf9" stroke="#d6d3d1" stroke-width="1.2" />
    <text x="${tbX + 12}" y="${tbY + 18}" font-size="11.5" font-weight="700" fill="#1c1917">${escXml(house.name)}</text>
    <text x="${tbX + 12}" y="${tbY + 33}" font-size="9.5" fill="#57534e">${escXml(house.address)}</text>
    <text x="${tbX + 12}" y="${tbY + 46}" font-size="9" font-weight="600" fill="#047857">${escXml(subtitle)}</text>
  </g>`);

  parts.push('</svg>');
  return parts.join('\n');
}

/**
 * Generate a crisp vector SVG solar altitude curve comparing Summer Solstice (Jun 21),
 * Equinox (Mar 20), and Winter Solstice (Dec 21) for the site (or any lat/lon).
 */
export function generateSunPathSvg(lat: number, lon: number): string {
  const width = 620;
  const height = 210;
  const padL = 44;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minHour = 5;
  const maxHour = 22;
  const maxAlt = 75;

  const xForHour = (h: number) => padL + ((h - minHour) / (maxHour - minHour)) * plotW;
  const yForAlt = (deg: number) => padT + (1 - Math.max(0, Math.min(maxAlt, deg)) / maxAlt) * plotH;

  const curves = [
    { label: 'Jun 21 (Summer)', doy: 172, offsetH: 2, color: '#d97706', dash: '' },
    { label: 'Mar 20 (Equinox)', doy: 79, offsetH: 1, color: '#059669', dash: '5,3' },
    { label: 'Dec 21 (Winter)', doy: 355, offsetH: 1, color: '#2563eb', dash: '3,3' },
  ];

  const pathParts: string[] = [];
  for (const c of curves) {
    const pts: string[] = [];
    for (let m = minHour * 60; m <= maxHour * 60; m += 15) {
      const d = new Date(Date.UTC(2026, 0, c.doy, 0, 0, 0));
      d.setUTCMinutes(m - c.offsetH * 60);
      const pos = SunCalc.getPosition(d, lat, lon);
      const altDeg = (pos.altitude * 180) / Math.PI;
      if (altDeg >= 0) {
        pts.push(`${fmt(xForHour(m / 60))},${fmt(yForAlt(altDeg))}`);
      }
    }
    if (pts.length > 1) {
      pathParts.push(
        `<polyline points="${pts.join(' ')}" fill="none" stroke="${c.color}" stroke-width="2.4" ${c.dash ? `stroke-dasharray="${c.dash}"` : ''} />`
      );
    }
  }

  const gridY = [0, 15, 30, 45, 60, 75]
    .map((deg) => {
      const y = yForAlt(deg);
      return `<line x1="${padL}" y1="${fmt(y)}" x2="${width - padR}" y2="${fmt(y)}" stroke="#e7e5e4" stroke-width="1" />
        <text x="${padL - 6}" y="${fmt(y + 3)}" text-anchor="end" font-size="9" fill="#57534e">${deg}°</text>`;
    })
    .join('');

  const gridX = [6, 8, 10, 12, 14, 16, 18, 20, 22]
    .map((h) => {
      const x = xForHour(h);
      return `<line x1="${fmt(x)}" y1="${padT}" x2="${fmt(x)}" y2="${height - padB}" stroke="#f5f5f4" stroke-width="1" />
        <text x="${fmt(x)}" y="${height - padB + 14}" text-anchor="middle" font-size="9" fill="#57534e">${String(h).padStart(2, '0')}:00</text>`;
    })
    .join('');

  const legend = curves
    .map(
      (c, i) => `<g transform="translate(${padL + i * 165}, 12)">
        <line x1="0" y1="0" x2="18" y2="0" stroke="${c.color}" stroke-width="2.4" ${c.dash ? `stroke-dasharray="${c.dash}"` : ''} />
        <text x="24" y="3" font-size="9.5" font-weight="600" fill="#292524">${escXml(c.label)}</text>
      </g>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Inter, system-ui, sans-serif">
    <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
    ${legend}
    ${gridY}
    ${gridX}
    <line x1="${padL}" y1="${height - padB}" x2="${width - padR}" y2="${height - padB}" stroke="#a8a29e" stroke-width="1.2" />
    ${pathParts.join('\n')}
    <text x="${padL + plotW / 2}" y="${height - 4}" text-anchor="middle" font-size="9" fill="#78716c">Local France Time (CET / CEST) · Solar Altitude (°)</text>
  </svg>`;
}
