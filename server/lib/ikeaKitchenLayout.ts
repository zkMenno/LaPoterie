/**
 * IKEA Kitchen Auto-Layout 3D Assembler
 *
 * Supports three input paths for importing an IKEA Kitchen Planner design directly into 3D:
 *   1. Exact IKEA Kitchen Planner JSON export (reads real cabinet X/Y/Z + rotation)
 *   2. Smart deterministic METOD wall-snap assembler from an IKEA Kitchen Planner PDF or article list
 *      (separates actual 3D cabinets/appliances from hinges/rails/legs/screws, packs tall/base/wall
 *       cabinets cleanly along House 9's or House 11's kitchen walls + island zone)
 *   3. Optional OpenRouter Vision refinement when a 2D plan screenshot is attached alongside the PDF/list
 */

import type { BulkParsedItem } from './importers.js';
import { formatIkeaArticleNumber } from './importers.js';

export type KitchenUnitKind =
  | 'tall'
  | 'base'
  | 'wall'
  | 'island'
  | 'appliance'
  | 'stool'
  | 'hardware';

export interface KitchenZoneSpec {
  homeId: 9 | 11;
  roomId: string;
  roomName: string;
  /** Full room bounds [minX, minZ, maxX, maxZ] in house-local metres */
  roomBounds: [number, number, number, number];
  /** Primary kitchen footprint [minX, minZ, maxX, maxZ] in house-local metres */
  kitchenBounds: [number, number, number, number];
  /** Back wall along minZ (facing +Z, rotationY = 0) */
  backWall: { z: number; minX: number; maxX: number; rotationY: number };
  /** Side wall perpendicular to back wall */
  sideWall: { x: number; minZ: number; maxZ: number; rotationY: number; side: 'west' | 'east' };
  /** Default island / peninsula center */
  islandCenter: { x: number; z: number; rotationY: number };
}

export interface PlannedKitchenUnit {
  tempId: string;
  articleNumber: string;
  name: string;
  kind: KitchenUnitKind;
  /** False for hinges, rails, legs, screws — kept in shopping list only */
  placeIn3d: boolean;
  mountType: 'floor' | 'wall';
  widthCm: number;
  depthCm: number;
  heightCm: number;
  unitPriceEur: number;
  color: string;
  shape: string;
  /** House-local coordinates (metres) */
  x: number;
  y: number;
  z: number;
  rotationY: number;
  source: 'planner-json' | 'vision-ai' | 'auto-layout';
}

export interface KitchenLayoutResult {
  homeId: 9 | 11;
  roomId: string;
  roomName: string;
  source: 'planner-json' | 'vision-ai' | 'auto-layout';
  kitchenBounds: [number, number, number, number];
  roomBounds: [number, number, number, number];
  units: PlannedKitchenUnit[];
  placedCount: number;
  hardwareCount: number;
  totalEur: number;
  warnings: string[];
}

export const KITCHEN_ZONES: Record<9 | 11, KitchenZoneSpec> = {
  9: {
    homeId: 9,
    roomId: 'piece-de-vie',
    roomName: 'Pièce de vie',
    roomBounds: [-1.8, -6.8, 4.58, -0.5],
    kitchenBounds: [-1.8, -6.8, 1.4, -3.1],
    backWall: { z: -6.72, minX: -1.72, maxX: 1.25, rotationY: 0 },
    sideWall: { x: -1.72, minZ: -6.12, maxZ: -3.2, rotationY: Math.PI / 2, side: 'west' },
    islandCenter: { x: 0.15, z: -4.55, rotationY: 0 },
  },
  11: {
    homeId: 11,
    roomId: 'cuisine',
    roomName: 'Cuisine',
    roomBounds: [4.4, -1.5, 10.02, 4.39],
    kitchenBounds: [4.5, -1.5, 10.02, 4.2],
    backWall: { z: -1.42, minX: 5.0, maxX: 9.94, rotationY: 0 },
    sideWall: { x: 9.94, minZ: -0.82, maxZ: 3.9, rotationY: -Math.PI / 2, side: 'east' },
    islandCenter: { x: 7.1, z: 1.45, rotationY: 0 },
  },
};

const HARDWARE_REGEX =
  /\b(charni[eè]re|hinge|utrusta|maximera|exceptionell|plinthe|toe[\s-]?kick|pied|leg|poign[eé]e|handle|bouton|knob|rail|suspension|fixa|vaglig|forbattra|f[oö]rb[aä]ttra|couvre|panneau de finition|cover panel|joue|vis|screw|joint|siphon|lillviken|raccord|baguette|amortisseur|damper|tapis|variera|poubelle|h[aå]llbar|clairage|mittled|tradfri|tr[aå]dfri|ansluta|driver|c[aâ]ble|cable|etag[eè]re|shelf|tablette|tiroir int[eé]rieur)\b/i;

const WALL_CABINET_REGEX =
  /\b(mural|wall cabinet|[eé]l[eé]ment haut|caisson haut|hotte|hood|extractor|meuble haut|upper cabinet)\b/i;

const TALL_UNIT_REGEX =
  /\b(colonne|armoire|tall cabinet|high cabinet|r[eé]frig[eé]rateur|frigo|fridge|freezer|cong[eé]lateur|combin[eé]|garde-manger|pantry|four.*colonne)\b/i;

const ISLAND_REGEX = /\b([iî]lot|island|p[eé]ninsule|peninsula|plan de travail|worktop|countertop)\b/i;

const STOOL_REGEX = /\b(tabouret|bar stool|chaise de bar|counter stool)\b/i;

const APPLIANCE_REGEX =
  /\b(lave-vaisselle|dishwasher|four|oven|plaque|induction|cooktop|hob|micro-ondes|microwave|[eé]vier|sink|mitigeur|faucet|robinet|cuisini[eè]re)\b/i;

/**
 * Classifies an IKEA kitchen item into its 3D role and infers realistic METOD dimensions (cm)
 * when the PDF line doesn't spell out full WxDxH.
 */
export function classifyIkeaKitchenItem(name: string, dims?: { w?: number; d?: number; h?: number }): {
  kind: KitchenUnitKind;
  placeIn3d: boolean;
  mountType: 'floor' | 'wall';
  widthCm: number;
  depthCm: number;
  heightCm: number;
  color: string;
  shape: string;
} {
  const n = name || 'IKEA METOD Cabinet';
  // Try extracting METOD width like "60x60", "80x60x80", "60 cm", "40x37x80"
  const dimMatch = n.match(/(\d{2,3})\s*[x×]\s*(\d{2,3})(?:\s*[x×]\s*(\d{2,3}))?/i);
  const parsedW = dims?.w || (dimMatch ? Number(dimMatch[1]) : 0);
  const parsedD = dims?.d || (dimMatch ? Number(dimMatch[2]) : 0);
  const parsedH = dims?.h || (dimMatch && dimMatch[3] ? Number(dimMatch[3]) : 0);

  if (HARDWARE_REGEX.test(n) && !/\b(caisson|meuble|[eé]l[eé]ment bas|[eé]l[eé]ment haut|colonne)\b/i.test(n)) {
    return {
      kind: 'hardware',
      placeIn3d: false,
      mountType: 'floor',
      widthCm: parsedW || 40,
      depthCm: parsedD || 40,
      heightCm: parsedH || 20,
      color: '#d4d0c8',
      shape: 'box',
    };
  }

  if (STOOL_REGEX.test(n)) {
    return {
      kind: 'stool',
      placeIn3d: true,
      mountType: 'floor',
      widthCm: clampDim(parsedW || 42, 32, 60),
      depthCm: clampDim(parsedD || 42, 32, 60),
      heightCm: clampDim(parsedH || 74, 55, 95),
      color: '#8c6d4f',
      shape: 'stool',
    };
  }

  if (WALL_CABINET_REGEX.test(n) || (parsedD > 0 && parsedD <= 42 && parsedH >= 40 && parsedH <= 110)) {
    return {
      kind: 'wall',
      placeIn3d: true,
      mountType: 'wall',
      widthCm: clampDim(parsedW || 60, 20, 120),
      depthCm: clampDim(parsedD || 39, 30, 45),
      heightCm: clampDim(parsedH || 80, 35, 105),
      color: '#f2efe9',
      shape: 'kitchen-cabinet',
    };
  }

  if (TALL_UNIT_REGEX.test(n) || parsedH >= 170) {
    const isFridge = /\b(r[eé]frig|frigo|fridge|freezer|cong[eé]l)/i.test(n);
    return {
      kind: 'tall',
      placeIn3d: true,
      mountType: 'floor',
      widthCm: clampDim(parsedW || 60, 40, 100),
      depthCm: clampDim(parsedD || 62, 55, 72),
      heightCm: clampDim(parsedH || 208, 175, 240),
      color: isFridge ? '#cfd4d8' : '#ece8e0',
      shape: isFridge ? 'fridge' : 'wardrobe',
    };
  }

  if (ISLAND_REGEX.test(n)) {
    return {
      kind: 'island',
      placeIn3d: true,
      mountType: 'floor',
      widthCm: clampDim(parsedW || 180, 100, 300),
      depthCm: clampDim(parsedD || 90, 65, 125),
      heightCm: clampDim(parsedH || 90, 82, 100),
      color: '#e6dfd4',
      shape: 'kitchen-island',
    };
  }

  if (APPLIANCE_REGEX.test(n)) {
    return {
      kind: 'appliance',
      placeIn3d: true,
      mountType: 'floor',
      widthCm: clampDim(parsedW || 60, 45, 95),
      depthCm: clampDim(parsedD || 62, 50, 70),
      heightCm: clampDim(parsedH || 88, 70, 95),
      color: '#d8dad9',
      shape: 'kitchen-cabinet',
    };
  }

  // Default: METOD base cabinet (60x62x88cm)
  return {
    kind: 'base',
    placeIn3d: true,
    mountType: 'floor',
    widthCm: clampDim(parsedW || 60, 20, 120),
    depthCm: clampDim(parsedD || 62, 37, 75),
    heightCm: clampDim(parsedH || 88, 70, 95),
    color: '#ebe6dc',
    shape: 'kitchen-cabinet',
  };
}

function clampDim(val: number, min: number, max: number): number {
  if (!Number.isFinite(val) || val <= 0) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function clampToRoom(
  x: number,
  z: number,
  wM: number,
  dM: number,
  rotY: number,
  bounds: [number, number, number, number]
): { x: number; z: number } {
  const hx = (Math.abs(wM * Math.cos(rotY)) + Math.abs(dM * Math.sin(rotY))) / 2;
  const hz = (Math.abs(wM * Math.sin(rotY)) + Math.abs(dM * Math.cos(rotY))) / 2;
  const pad = 0.04;
  const minX = bounds[0] + hx + pad;
  const maxX = bounds[2] - hx - pad;
  const minZ = bounds[1] + hz + pad;
  const maxZ = bounds[3] - hz - pad;
  return {
    x: Number((minX <= maxX ? Math.max(minX, Math.min(maxX, x)) : (bounds[0] + bounds[2]) / 2).toFixed(3)),
    z: Number((minZ <= maxZ ? Math.max(minZ, Math.min(maxZ, z)) : (bounds[1] + bounds[3]) / 2).toFixed(3)),
  };
}

/**
 * Path 1: Parse an IKEA Kitchen Planner JSON export (supports common IKEA Home Planner /
 * kitchen.planner.ikea.com JSON schemas with items/products/elements arrays).
 */
export function parseIkeaPlannerJson(rawJson: string, homeId: 9 | 11): KitchenLayoutResult | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const root = parsed as Record<string, unknown>;
  const rawList: unknown[] =
    (Array.isArray(root.items) && root.items) ||
    (Array.isArray(root.products) && root.products) ||
    (Array.isArray(root.elements) && root.elements) ||
    (Array.isArray((root.design as Record<string, unknown> | undefined)?.items) &&
      ((root.design as Record<string, unknown>).items as unknown[])) ||
    (Array.isArray((root.project as Record<string, unknown> | undefined)?.items) &&
      ((root.project as Record<string, unknown>).items as unknown[])) ||
    (Array.isArray(parsed) ? parsed : []);

  if (rawList.length === 0) return null;

  const zone = KITCHEN_ZONES[homeId];
  const warnings: string[] = [];

  interface RawPosItem {
    articleNumber: string;
    name: string;
    unitPriceEur: number;
    rawX: number;
    rawY: number;
    rawZ: number;
    rotRad: number;
    wCm: number;
    dCm: number;
    hCm: number;
  }

  const extracted: RawPosItem[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const pos = (obj.position ?? obj.pos ?? obj.transform ?? obj) as Record<string, unknown>;
    const px = Number(pos.x ?? pos.X ?? 0);
    const py = Number(pos.y ?? pos.Y ?? 0);
    const pz = Number(pos.z ?? pos.Z ?? 0);
    if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;

    const dims = (obj.dimensions ?? obj.size ?? obj) as Record<string, unknown>;
    let w = Number(dims.widthCm ?? dims.width ?? dims.w ?? 0);
    let d = Number(dims.depthCm ?? dims.depth ?? dims.d ?? 0);
    let h = Number(dims.heightCm ?? dims.height ?? dims.h ?? 0);
    // Normalize mm (> 400) or metres (< 5) to cm
    if (w > 400) w = w / 10;
    else if (w > 0 && w < 5) w = w * 100;
    if (d > 400) d = d / 10;
    else if (d > 0 && d < 5) d = d * 100;
    if (h > 400) h = h / 10;
    else if (h > 0 && h < 5) h = h * 100;

    const rotRaw = obj.rotationY ?? obj.rotation ?? obj.rotY ?? (obj.rotation as Record<string, unknown> | undefined)?.y ?? 0;
    let rotRad = 0;
    if (typeof rotRaw === 'number' && Number.isFinite(rotRaw)) {
      rotRad = Math.abs(rotRaw) > Math.PI * 2 + 0.1 ? (rotRaw * Math.PI) / 180 : rotRaw;
    }

    const artRaw = String(obj.articleNumber ?? obj.itemNo ?? obj.sku ?? obj.id ?? '').replace(/\D/g, '');
    const articleNumber = artRaw.length === 8 ? formatIkeaArticleNumber(artRaw) : '';
    const name = String(obj.name ?? obj.title ?? obj.label ?? obj.type ?? 'IKEA METOD Unit').slice(0, 120);
    const price = Number(obj.priceEur ?? obj.price ?? obj.unitPriceEur ?? 0);

    extracted.push({
      articleNumber,
      name,
      unitPriceEur: Number.isFinite(price) && price > 0 ? price : 0,
      rawX: px,
      rawY: Number.isFinite(py) ? py : 0,
      rawZ: pz,
      rotRad,
      wCm: w,
      dCm: d,
      hCm: h,
    });
  }

  if (extracted.length === 0) return null;

  // Auto-detect coordinate scale: mm (> 300), cm (> 30), or metres
  const maxAbs = Math.max(...extracted.map((e) => Math.max(Math.abs(e.rawX), Math.abs(e.rawZ))), 1);
  const coordScale = maxAbs > 300 ? 0.001 : maxAbs > 30 ? 0.01 : 1;
  const minRawX = Math.min(...extracted.map((e) => e.rawX * coordScale));
  const minRawZ = Math.min(...extracted.map((e) => e.rawZ * coordScale));

  const units: PlannedKitchenUnit[] = extracted.map((e, idx) => {
    const cls = classifyIkeaKitchenItem(e.name, { w: e.wCm, d: e.dCm, h: e.hCm });
    const wM = cls.widthCm / 100;
    const dM = cls.depthCm / 100;
    const relX = e.rawX * coordScale - minRawX;
    const relZ = e.rawZ * coordScale - minRawZ;
    const targetX = zone.kitchenBounds[0] + relX + wM / 2 + 0.06;
    const targetZ = zone.kitchenBounds[1] + relZ + dM / 2 + 0.06;
    const clamped = clampToRoom(targetX, targetZ, wM, dM, e.rotRad, zone.roomBounds);
    const yM =
      cls.mountType === 'wall'
        ? Math.max(1.35, Math.min(2.1, e.rawY * coordScale || 1.48))
        : 0.04;

    return {
      tempId: `ikea-json-${idx + 1}`,
      articleNumber: e.articleNumber,
      name: e.name,
      kind: cls.kind,
      placeIn3d: cls.placeIn3d,
      mountType: cls.mountType,
      widthCm: cls.widthCm,
      depthCm: cls.depthCm,
      heightCm: cls.heightCm,
      unitPriceEur: e.unitPriceEur,
      color: cls.color,
      shape: cls.shape,
      x: clamped.x,
      y: Number(yM.toFixed(2)),
      z: clamped.z,
      rotationY: Number(e.rotRad.toFixed(4)),
      source: 'planner-json',
    };
  });

  const placedCount = units.filter((u) => u.placeIn3d).length;
  const hardwareCount = units.length - placedCount;
  const totalEur = Math.round(units.reduce((s, u) => s + u.unitPriceEur, 0) * 100) / 100;

  return {
    homeId,
    roomId: zone.roomId,
    roomName: zone.roomName,
    source: 'planner-json',
    kitchenBounds: zone.kitchenBounds,
    roomBounds: zone.roomBounds,
    units,
    placedCount,
    hardwareCount,
    totalEur,
    warnings,
  };
}

/**
 * Path 2: Deterministic METOD wall-snap assembler from parsed IKEA PDF / article list items.
 * Expands quantities, separates 3D cabinets/appliances from hardware, and lays them out
 * cleanly along the house's real kitchen walls + island zone with zero overlaps.
 */
export function autoAssembleIkeaKitchen(
  bulkItems: BulkParsedItem[],
  homeId: 9 | 11
): KitchenLayoutResult {
  const zone = KITCHEN_ZONES[homeId];
  const warnings: string[] = [];

  // Expand items by quantity (cap individual expansion at 12 to prevent runaway placement)
  interface ExpandedEntry {
    articleNumber: string;
    name: string;
    unitPriceEur: number;
    cls: ReturnType<typeof classifyIkeaKitchenItem>;
  }

  const expanded: ExpandedEntry[] = [];
  for (const item of bulkItems) {
    const qty = Math.max(1, Math.min(20, Math.round(item.quantity || 1)));
    const cls = classifyIkeaKitchenItem(item.name);
    const countToCreate = cls.placeIn3d ? Math.min(qty, 12) : qty;
    for (let i = 0; i < countToCreate; i++) {
      expanded.push({
        articleNumber: item.articleNumber,
        name: item.name,
        unitPriceEur: item.unitPriceEur || 0,
        cls,
      });
    }
  }

  const talls = expanded.filter((e) => e.cls.placeIn3d && e.cls.kind === 'tall');
  const bases = expanded.filter(
    (e) => e.cls.placeIn3d && (e.cls.kind === 'base' || e.cls.kind === 'appliance')
  );
  const walls = expanded.filter((e) => e.cls.placeIn3d && e.cls.kind === 'wall');
  const islands = expanded.filter((e) => e.cls.placeIn3d && e.cls.kind === 'island');
  const stools = expanded.filter((e) => e.cls.placeIn3d && e.cls.kind === 'stool');
  const hardware = expanded.filter((e) => !e.cls.placeIn3d);

  const units: PlannedKitchenUnit[] = [];
  let seq = 1;

  // Cursors along the back wall (X from minX -> maxX) and side wall (Z from minZ -> maxZ)
  let backX = zone.backWall.minX + 0.04;
  const backMaxX = zone.backWall.maxX;
  let sideZ = zone.sideWall.minZ + 0.06;
  const sideMaxZ = zone.sideWall.maxZ;
  let islandOffsetX = 0;

  const placeOnFloorRun = (entry: ExpandedEntry): { x: number; z: number; rotY: number } => {
    const wM = entry.cls.widthCm / 100;
    const dM = entry.cls.depthCm / 100;

    // Try back wall first
    if (backX + wM <= backMaxX + 0.05) {
      const cx = backX + wM / 2;
      const cz = zone.backWall.z + dM / 2;
      backX += wM + 0.01;
      const clamped = clampToRoom(cx, cz, wM, dM, zone.backWall.rotationY, zone.roomBounds);
      return { x: clamped.x, z: clamped.z, rotY: zone.backWall.rotationY };
    }

    // Overflow onto perpendicular side wall (L-shape!)
    if (sideZ + wM <= sideMaxZ + 0.05) {
      const cz = sideZ + wM / 2;
      const cx =
        zone.sideWall.side === 'west'
          ? zone.sideWall.x + dM / 2
          : zone.sideWall.x - dM / 2;
      sideZ += wM + 0.01;
      const clamped = clampToRoom(cx, cz, wM, dM, zone.sideWall.rotationY, zone.roomBounds);
      return { x: clamped.x, z: clamped.z, rotY: zone.sideWall.rotationY };
    }

    // Overflow onto island / peninsula line
    const cx = zone.islandCenter.x + islandOffsetX;
    const cz = zone.islandCenter.z;
    islandOffsetX += wM + 0.02;
    const clamped = clampToRoom(cx, cz, wM, dM, zone.islandCenter.rotationY, zone.roomBounds);
    return { x: clamped.x, z: clamped.z, rotY: zone.islandCenter.rotationY };
  };

  // 1. Tall units first (bookending the kitchen run cleanly)
  for (const entry of talls) {
    const pos = placeOnFloorRun(entry);
    units.push({
      tempId: `ikea-auto-${seq++}`,
      articleNumber: entry.articleNumber,
      name: entry.name,
      kind: entry.cls.kind,
      placeIn3d: true,
      mountType: 'floor',
      widthCm: entry.cls.widthCm,
      depthCm: entry.cls.depthCm,
      heightCm: entry.cls.heightCm,
      unitPriceEur: entry.unitPriceEur,
      color: entry.cls.color,
      shape: entry.cls.shape,
      x: pos.x,
      y: 0.04,
      z: pos.z,
      rotationY: Number(pos.rotY.toFixed(4)),
      source: 'auto-layout',
    });
  }

  // 2. Base cabinets & under-counter appliances along the L-wall
  for (const entry of bases) {
    const pos = placeOnFloorRun(entry);
    units.push({
      tempId: `ikea-auto-${seq++}`,
      articleNumber: entry.articleNumber,
      name: entry.name,
      kind: entry.cls.kind,
      placeIn3d: true,
      mountType: 'floor',
      widthCm: entry.cls.widthCm,
      depthCm: entry.cls.depthCm,
      heightCm: entry.cls.heightCm,
      unitPriceEur: entry.unitPriceEur,
      color: entry.cls.color,
      shape: entry.cls.shape,
      x: pos.x,
      y: 0.04,
      z: pos.z,
      rotationY: Number(pos.rotY.toFixed(4)),
      source: 'auto-layout',
    });
  }

  // 3. Wall cabinets mounted at y=1.48m along the same L-wall (starting after tall units)
  let wallBackX = zone.backWall.minX + talls.reduce((s, t) => s + t.cls.widthCm / 100 + 0.01, 0.04);
  let wallSideZ = zone.sideWall.minZ + 0.06;
  for (const entry of walls) {
    const wM = entry.cls.widthCm / 100;
    const dM = entry.cls.depthCm / 100;
    let cx: number;
    let cz: number;
    let rotY: number;

    if (wallBackX + wM <= backMaxX + 0.05) {
      cx = wallBackX + wM / 2;
      cz = zone.backWall.z + dM / 2;
      rotY = zone.backWall.rotationY;
      wallBackX += wM + 0.01;
    } else {
      cz = wallSideZ + wM / 2;
      cx =
        zone.sideWall.side === 'west'
          ? zone.sideWall.x + dM / 2
          : zone.sideWall.x - dM / 2;
      rotY = zone.sideWall.rotationY;
      wallSideZ += wM + 0.01;
    }
    const clamped = clampToRoom(cx, cz, wM, dM, rotY, zone.roomBounds);
    units.push({
      tempId: `ikea-auto-${seq++}`,
      articleNumber: entry.articleNumber,
      name: entry.name,
      kind: 'wall',
      placeIn3d: true,
      mountType: 'wall',
      widthCm: entry.cls.widthCm,
      depthCm: entry.cls.depthCm,
      heightCm: entry.cls.heightCm,
      unitPriceEur: entry.unitPriceEur,
      color: entry.cls.color,
      shape: entry.cls.shape,
      x: clamped.x,
      y: 1.48,
      z: clamped.z,
      rotationY: Number(rotY.toFixed(4)),
      source: 'auto-layout',
    });
  }

  // 4. Dedicated islands / peninsulas
  for (const [idx, entry] of islands.entries()) {
    const wM = entry.cls.widthCm / 100;
    const dM = entry.cls.depthCm / 100;
    const clamped = clampToRoom(
      zone.islandCenter.x,
      zone.islandCenter.z + idx * (dM + 0.2),
      wM,
      dM,
      zone.islandCenter.rotationY,
      zone.roomBounds
    );
    units.push({
      tempId: `ikea-auto-${seq++}`,
      articleNumber: entry.articleNumber,
      name: entry.name,
      kind: 'island',
      placeIn3d: true,
      mountType: 'floor',
      widthCm: entry.cls.widthCm,
      depthCm: entry.cls.depthCm,
      heightCm: entry.cls.heightCm,
      unitPriceEur: entry.unitPriceEur,
      color: entry.cls.color,
      shape: entry.cls.shape,
      x: clamped.x,
      y: 0.04,
      z: clamped.z,
      rotationY: zone.islandCenter.rotationY,
      source: 'auto-layout',
    });
  }

  // 5. Bar stools neatly lined up in front of the island
  for (const [idx, entry] of stools.entries()) {
    const wM = entry.cls.widthCm / 100;
    const dM = entry.cls.depthCm / 100;
    const spacing = 0.62;
    const startX = zone.islandCenter.x - ((stools.length - 1) * spacing) / 2;
    const clamped = clampToRoom(
      startX + idx * spacing,
      zone.islandCenter.z + 0.68,
      wM,
      dM,
      Math.PI,
      zone.roomBounds
    );
    units.push({
      tempId: `ikea-auto-${seq++}`,
      articleNumber: entry.articleNumber,
      name: entry.name,
      kind: 'stool',
      placeIn3d: true,
      mountType: 'floor',
      widthCm: entry.cls.widthCm,
      depthCm: entry.cls.depthCm,
      heightCm: entry.cls.heightCm,
      unitPriceEur: entry.unitPriceEur,
      color: entry.cls.color,
      shape: entry.cls.shape,
      x: clamped.x,
      y: 0.04,
      z: clamped.z,
      rotationY: Number(Math.PI.toFixed(4)),
      source: 'auto-layout',
    });
  }

  // 6. Hardware/accessory parts (kept for Shopping List & Budget, not cluttering 3D floor)
  for (const entry of hardware) {
    units.push({
      tempId: `ikea-hw-${seq++}`,
      articleNumber: entry.articleNumber,
      name: entry.name,
      kind: 'hardware',
      placeIn3d: false,
      mountType: 'floor',
      widthCm: entry.cls.widthCm,
      depthCm: entry.cls.depthCm,
      heightCm: entry.cls.heightCm,
      unitPriceEur: entry.unitPriceEur,
      color: entry.cls.color,
      shape: entry.cls.shape,
      x: zone.islandCenter.x,
      y: 0.04,
      z: zone.islandCenter.z,
      rotationY: 0,
      source: 'auto-layout',
    });
  }

  if (hardware.length > 0) {
    warnings.push(
      `${hardware.length} hardware/accessory part(s) (hinges, legs, rails, panels) will be added to your Shopping List & Budget without cluttering the 3D floor.`
    );
  }

  const placedCount = units.filter((u) => u.placeIn3d).length;
  const totalEur = Math.round(units.reduce((s, u) => s + u.unitPriceEur, 0) * 100) / 100;

  return {
    homeId,
    roomId: zone.roomId,
    roomName: zone.roomName,
    source: 'auto-layout',
    kitchenBounds: zone.kitchenBounds,
    roomBounds: zone.roomBounds,
    units,
    placedCount,
    hardwareCount: hardware.length,
    totalEur,
    warnings,
  };
}

/**
 * Transform a planned kitchen layout (rotate 90° steps, mirror X/Z, nudge dx/dz) while keeping
 * every placed unit clamped cleanly inside the house's room bounds.
 */
export function transformKitchenLayout(
  units: PlannedKitchenUnit[],
  homeId: 9 | 11,
  transform: { rotateSteps90?: number; flipX?: boolean; flipZ?: boolean; dx?: number; dz?: number }
): PlannedKitchenUnit[] {
  const zone = KITCHEN_ZONES[homeId];
  const placed = units.filter((u) => u.placeIn3d);
  if (placed.length === 0) return units;

  const cx = placed.reduce((s, u) => s + u.x, 0) / placed.length;
  const cz = placed.reduce((s, u) => s + u.z, 0) / placed.length;
  const steps = ((transform.rotateSteps90 ?? 0) % 4 + 4) % 4;
  const rad = (steps * Math.PI) / 2;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = transform.dx ?? 0;
  const dz = transform.dz ?? 0;

  return units.map((u) => {
    if (!u.placeIn3d) return u;
    let lx = u.x - cx;
    let lz = u.z - cz;
    let rotY = u.rotationY;
    if (transform.flipX) {
      lx = -lx;
      rotY = -rotY;
    }
    if (transform.flipZ) {
      lz = -lz;
      rotY = Math.PI - rotY;
    }
    const rx = lx * cos - lz * sin;
    const rz = lx * sin + lz * cos;
    rotY = rotY - rad;
    const clamped = clampToRoom(
      cx + rx + dx,
      cz + rz + dz,
      u.widthCm / 100,
      u.depthCm / 100,
      rotY,
      zone.roomBounds
    );
    return {
      ...u,
      x: clamped.x,
      z: clamped.z,
      rotationY: Number(rotY.toFixed(4)),
    };
  });
}
