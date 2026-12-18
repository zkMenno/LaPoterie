export type FinishSurface = 'floor' | 'walls' | 'accent_wall' | 'ceiling' | 'kitchen';

export type FinishCategory = 'floor' | 'wall' | 'kitchen';

export type FinishTone = 'Warm' | 'Neutral' | 'Cool' | 'Natural' | 'Bold';

export type FinishSheen = 'Ultra Matte' | 'Matte' | 'Honed' | 'Satin' | 'Polished';

export interface FinishSpec {
  id: string;
  name: string;
  subtitle?: string;
  category: FinishCategory;
  swatchHex: string;
  secondaryHex: string;
  tone: FinishTone;
  sheen: FinishSheen;
  roughness: number;
  metalness: number;
  bumpScale: number;
  /** World-space tile size in meters [widthM, heightM] for seamless 1-UV-per-meter surfaces. */
  tileSizeM: [number, number];
  description: string;
}

export interface RoomFinishRecord {
  homeId: number;
  roomId: string;
  surface: FinishSurface;
  finishId: string;
  updatedBy: number | null;
  updatedAt: string;
}

export const FINISH_SURFACES: readonly FinishSurface[] = [
  'floor',
  'walls',
  'accent_wall',
  'ceiling',
  'kitchen',
] as const;

export const SURFACE_LABELS: Record<FinishSurface, string> = {
  floor: 'Floor',
  walls: 'Walls',
  accent_wall: 'Accent Wall',
  ceiling: 'Ceiling',
  kitchen: 'Kitchen',
};

export const BUILDER_DEFAULT_FINISHES: Record<FinishSurface, string> = {
  floor: 'floor-oak-natural',
  // RAL 9010 Pure White on all plaster walls and ceilings, both houses (Joscelyne, 16/12). House 9's wood
  // feature walls are separate wood meshes and keep their wood.
  walls: 'wall-ral-9010',
  accent_wall: 'wall-ral-9010',
  ceiling: 'wall-ral-9010',
  kitchen: 'kitchen-matte-cashmere',
};

export const FINISH_CATALOG: readonly FinishSpec[] = [
  // ── FLOORS (8) ─────────────────────────────────────────────────────────────
  {
    id: 'floor-oak-natural',
    name: 'Natural European Oak Plank',
    subtitle: 'Wide-plank brushed oak',
    category: 'floor',
    swatchHex: '#c8a77b',
    secondaryHex: '#9d7a4f',
    tone: 'Warm',
    sheen: 'Satin',
    roughness: 0.56,
    metalness: 0.04,
    bumpScale: 0.018,
    tileSizeM: [1.8, 1.44],
    description: '18 cm wide engineered European oak boards with warm honey grain and micro-bevel seams.',
  },
  {
    id: 'floor-oak-herringbone',
    name: 'Herringbone Warm Oak',
    subtitle: 'Point de Hongrie parquet',
    category: 'floor',
    swatchHex: '#bd9666',
    secondaryHex: '#8d683e',
    tone: 'Warm',
    sheen: 'Satin',
    roughness: 0.52,
    metalness: 0.05,
    bumpScale: 0.02,
    tileSizeM: [1.4, 1.4],
    description: 'Classic French herringbone oak parquet with alternating grain reflectance under grazing sunlight.',
  },
  {
    id: 'floor-oak-nordic',
    name: 'Bleached Nordic Oak',
    subtitle: 'Whitewashed matte plank',
    category: 'floor',
    swatchHex: '#dfd3be',
    secondaryHex: '#c4b59b',
    tone: 'Neutral',
    sheen: 'Matte',
    roughness: 0.68,
    metalness: 0.02,
    bumpScale: 0.016,
    tileSizeM: [1.8, 1.44],
    description: 'Pale lye-washed Scandinavian oak planks with a soft matte soap finish that amplifies daylight.',
  },
  {
    id: 'floor-travertine-light',
    name: 'Light Travertine Stone Tile',
    subtitle: 'Roman-cut porous limestone',
    category: 'floor',
    swatchHex: '#ded3bf',
    secondaryHex: '#b9ac94',
    tone: 'Warm',
    sheen: 'Honed',
    roughness: 0.68,
    metalness: 0.03,
    bumpScale: 0.022,
    tileSizeM: [1.8, 1.8],
    description: 'Cream-ivory travertine slabs laid in running bond with natural horizontal mineral veining.',
  },
  {
    id: 'floor-limestone-honed',
    name: 'Honed Warm Limestone',
    subtitle: 'Pierre de Bourgogne',
    category: 'floor',
    swatchHex: '#d5c9b3',
    secondaryHex: '#b5a68e',
    tone: 'Natural',
    sheen: 'Honed',
    roughness: 0.64,
    metalness: 0.03,
    bumpScale: 0.016,
    tileSizeM: [1.8, 1.8],
    description: 'Velvety honed Charentais limestone flagstones with subtle fossil flecks and pale lime grout.',
  },
  {
    id: 'floor-porcelain-greige',
    name: 'Large-Format Greige Porcelain',
    subtitle: '80×80 cm rectified tile',
    category: 'floor',
    swatchHex: '#bfb8ad',
    secondaryHex: '#9d968b',
    tone: 'Neutral',
    sheen: 'Satin',
    roughness: 0.48,
    metalness: 0.06,
    bumpScale: 0.01,
    tileSizeM: [2.4, 2.4],
    description: 'Contemporary 80×80 cm rectified greige porcelain with hairline grout joints and quiet mineral movement.',
  },
  {
    id: 'floor-microcement-polished',
    name: 'Polished Microcement',
    subtitle: 'Béton ciré minéral',
    category: 'floor',
    swatchHex: '#bab3a7',
    secondaryHex: '#9b9387',
    tone: 'Cool',
    sheen: 'Polished',
    roughness: 0.34,
    metalness: 0.08,
    bumpScale: 0.008,
    tileSizeM: [2.2, 2.2],
    description: 'Seamless hand-troweled mineral microcement with subtle tonal clouds and a soft sunlit sheen.',
  },
  {
    id: 'floor-terracotta-tomette',
    name: 'Terracotta Tomette',
    subtitle: 'Charentais baked clay',
    category: 'floor',
    swatchHex: '#b96949',
    secondaryHex: '#8d482e',
    tone: 'Warm',
    sheen: 'Honed',
    roughness: 0.72,
    metalness: 0.02,
    bumpScale: 0.022,
    tileSizeM: [1.2, 1.2],
    description: 'Traditional French kiln-fired terracotta tiles with organic clay shading and wide pale lime joints.',
  },

  // ── WALLS, TILES & ACCENT WALLS (13) ──────────────────────────────────────────────
  {
    id: 'wall-ral-9010',
    name: 'RAL 9010 Pure White',
    subtitle: 'Builder default paint (RAL 9010)',
    category: 'wall',
    swatchHex: '#f1ece1',
    secondaryHex: '#e4dfd3',
    tone: 'Warm',
    sheen: 'Matte',
    roughness: 0.9,
    metalness: 0.0,
    bumpScale: 0.004,
    tileSizeM: [1.4, 1.4],
    description: 'RAL 9010 Pure White (approx. sRGB 241, 236, 225): the soft, slightly warm white used on every plaster wall and ceiling.',
  },
  {
    id: 'wall-chalk-white',
    name: 'Warm Chalk White',
    subtitle: 'Builder plaster default',
    category: 'wall',
    swatchHex: '#f4f0e8',
    secondaryHex: '#e6dfd3',
    tone: 'Warm',
    sheen: 'Ultra Matte',
    roughness: 0.93,
    metalness: 0.0,
    bumpScale: 0.005,
    tileSizeM: [1.4, 1.4],
    description: 'Soft mineral chalk white with warm undertone that bounces afternoon sunlight gently.',
  },
  {
    id: 'wall-linen-beige',
    name: 'Soft Linen Beige',
    subtitle: 'Warm architectural neutral',
    category: 'wall',
    swatchHex: '#e6dccb',
    secondaryHex: '#d4c6b0',
    tone: 'Warm',
    sheen: 'Matte',
    roughness: 0.9,
    metalness: 0.0,
    bumpScale: 0.007,
    tileSizeM: [1.4, 1.4],
    description: 'Calm, sun-warmed flax-linen beige paint with an ultra-fine velvety finish.',
  },
  {
    id: 'wall-limewash-sand',
    name: 'French Limewash Sand',
    subtitle: 'Chaux brossée',
    category: 'wall',
    swatchHex: '#dcd0bc',
    secondaryHex: '#c2b198',
    tone: 'Natural',
    sheen: 'Ultra Matte',
    roughness: 0.95,
    metalness: 0.0,
    bumpScale: 0.014,
    tileSizeM: [1.8, 1.8],
    description: 'Hand-brushed slaked lime wash with soft mineral clouds and authentic Charentais depth.',
  },
  {
    id: 'wall-sage-matte',
    name: 'Sage Green Matte',
    subtitle: 'Muted botanical mineral',
    category: 'wall',
    swatchHex: '#a7b5a1',
    secondaryHex: '#8d9d87',
    tone: 'Natural',
    sheen: 'Matte',
    roughness: 0.89,
    metalness: 0.0,
    bumpScale: 0.006,
    tileSizeM: [1.4, 1.4],
    description: 'Tranquil French sage matte paint that pairs effortlessly with European oak and pale stone.',
  },
  {
    id: 'wall-deep-eucalyptus',
    name: 'Deep Eucalyptus',
    subtitle: 'Velvet botanical accent',
    category: 'wall',
    swatchHex: '#4f685c',
    secondaryHex: '#3b5146',
    tone: 'Bold',
    sheen: 'Matte',
    roughness: 0.86,
    metalness: 0.01,
    bumpScale: 0.007,
    tileSizeM: [1.4, 1.4],
    description: 'Rich, enveloping eucalyptus green suited for architectural feature walls and dining alcoves.',
  },
  {
    id: 'wall-terracotta-clay',
    name: 'Terracotta Clay',
    subtitle: 'Enduit terre cuite',
    category: 'wall',
    swatchHex: '#b97558',
    secondaryHex: '#9a5b41',
    tone: 'Warm',
    sheen: 'Ultra Matte',
    roughness: 0.93,
    metalness: 0.0,
    bumpScale: 0.014,
    tileSizeM: [1.6, 1.6],
    description: 'Earthy sunlit clay-lime plaster with soft trowel movement inspired by Charente rooftops.',
  },
  {
    id: 'wall-warm-charcoal',
    name: 'Warm Charcoal',
    subtitle: 'Architectural basalt matte',
    category: 'wall',
    swatchHex: '#42403e',
    secondaryHex: '#2f2d2b',
    tone: 'Bold',
    sheen: 'Matte',
    roughness: 0.85,
    metalness: 0.02,
    bumpScale: 0.007,
    tileSizeM: [1.4, 1.4],
    description: 'Grounded warm basalt-charcoal matte ideal behind TV walls, headboards, and dark joinery.',
  },
  {
    id: 'wall-oak-slats',
    name: 'Vertical Oak Slat Paneling',
    subtitle: 'Tasseaux bois acoustiques',
    category: 'wall',
    swatchHex: '#b98d5c',
    secondaryHex: '#2b2825',
    tone: 'Warm',
    sheen: 'Satin',
    roughness: 0.66,
    metalness: 0.03,
    bumpScale: 0.045,
    tileSizeM: [0.9, 2.0],
    description: 'Architectural vertical European oak acoustic slats mounted over recessed charcoal felt.',
  },
  {
    id: 'wall-exposed-stone',
    name: 'Exposed Pale Stone',
    subtitle: 'Pierre de taille Charentaise',
    category: 'wall',
    swatchHex: '#d8cfb8',
    secondaryHex: '#b2a68d',
    tone: 'Natural',
    sheen: 'Honed',
    roughness: 0.88,
    metalness: 0.01,
    bumpScale: 0.036,
    tileSizeM: [2.0, 1.4],
    description: 'Dressed pale Charentais limestone blocks with recessed lime-sand mortar joints.',
  },
  {
    id: 'wall-plaster-greige',
    name: 'Matte Plaster Greige',
    subtitle: 'Enduit minéral grège',
    category: 'wall',
    swatchHex: '#c8bfb2',
    secondaryHex: '#b1a799',
    tone: 'Neutral',
    sheen: 'Ultra Matte',
    roughness: 0.92,
    metalness: 0.0,
    bumpScale: 0.012,
    tileSizeM: [1.6, 1.6],
    description: 'Troweled architectural mineral plaster in balanced warm greige with soft tonal depth.',
  },
  {
    id: 'wall-tile-zellige-white',
    name: 'White Zellige Tile',
    subtitle: '10×10 cm glazed wall tile',
    category: 'wall',
    swatchHex: '#eeeae2',
    secondaryHex: '#cfc8bb',
    tone: 'Warm',
    sheen: 'Polished',
    roughness: 0.22,
    metalness: 0.04,
    bumpScale: 0.012,
    tileSizeM: [0.6, 0.6],
    description: 'Hand-glazed off-white 10×10 cm zellige with slight tone variation and fine pale grout, for showers and wet walls.',
  },
  {
    id: 'wall-tile-subway-white',
    name: 'White Subway Tile',
    subtitle: '7.5×15 cm, brick bond',
    category: 'wall',
    swatchHex: '#f1efea',
    secondaryHex: '#d6d2ca',
    tone: 'Neutral',
    sheen: 'Satin',
    roughness: 0.3,
    metalness: 0.03,
    bumpScale: 0.01,
    tileSizeM: [0.6, 0.6],
    description: 'Classic white 7.5×15 cm metro tile laid in running bond with light grey grout.',
  },
  {
    id: 'wall-tile-porcelain-greige',
    name: 'Greige Porcelain Wall Tile',
    subtitle: '30×60 cm, rectified',
    category: 'wall',
    swatchHex: '#c9c2b6',
    secondaryHex: '#a59e92',
    tone: 'Neutral',
    sheen: 'Honed',
    roughness: 0.42,
    metalness: 0.05,
    bumpScale: 0.008,
    tileSizeM: [1.2, 1.2],
    description: 'Large-format 30×60 cm greige porcelain laid landscape in half bond, hairline joints.',
  },

  // ── KITCHEN & JOINERY FRONTS (6) ───────────────────────────────────────────
  {
    id: 'kitchen-matte-cashmere',
    name: 'Matte Cashmere',
    subtitle: 'Silky taupe-cashmere lacquer',
    category: 'kitchen',
    swatchHex: '#cfc4b5',
    secondaryHex: '#b8ac9c',
    tone: 'Warm',
    sheen: 'Matte',
    roughness: 0.52,
    metalness: 0.03,
    bumpScale: 0.008,
    tileSizeM: [0.8, 0.8],
    description: 'Anti-fingerprint ultra-matte cashmere lacquer fronts with crisp shadow-gap door reveals.',
  },
  {
    id: 'kitchen-natural-oak',
    name: 'Natural Oak Veneer',
    subtitle: 'Rift-cut vertical oak',
    category: 'kitchen',
    swatchHex: '#c29c6d',
    secondaryHex: '#9c784d',
    tone: 'Warm',
    sheen: 'Satin',
    roughness: 0.48,
    metalness: 0.04,
    bumpScale: 0.014,
    tileSizeM: [0.8, 0.9],
    description: 'Book-matched vertical European oak veneer cabinetry with fine matte-satin protective varnish.',
  },
  {
    id: 'kitchen-smoked-walnut',
    name: 'Smoked Walnut',
    subtitle: 'Architectural dark walnut',
    category: 'kitchen',
    swatchHex: '#5c4232',
    secondaryHex: '#3f2b1f',
    tone: 'Bold',
    sheen: 'Satin',
    roughness: 0.44,
    metalness: 0.05,
    bumpScale: 0.015,
    tileSizeM: [0.8, 0.9],
    description: 'Deep smoked walnut veneer with rich chocolate grain and refined architectural contrast.',
  },
  {
    id: 'kitchen-sage-lacquer',
    name: 'Sage Lacquer',
    subtitle: 'Muted satin green front',
    category: 'kitchen',
    swatchHex: '#8fa08b',
    secondaryHex: '#768872',
    tone: 'Natural',
    sheen: 'Satin',
    roughness: 0.4,
    metalness: 0.05,
    bumpScale: 0.008,
    tileSizeM: [0.8, 0.8],
    description: 'Soft botanical sage-green satin lacquer cabinetry with crisp door seams.',
  },
  {
    id: 'kitchen-anthracite-matte',
    name: 'Anthracite Matte',
    subtitle: 'Fenix-style deep graphite',
    category: 'kitchen',
    swatchHex: '#35383c',
    secondaryHex: '#25272b',
    tone: 'Cool',
    sheen: 'Ultra Matte',
    roughness: 0.56,
    metalness: 0.06,
    bumpScale: 0.008,
    tileSizeM: [0.8, 0.8],
    description: 'Architectural super-matte graphite-anthracite fronts matching dark aluminum window joinery.',
  },
  {
    id: 'kitchen-white-shaker',
    name: 'Warm White Shaker',
    subtitle: 'Framed French country door',
    category: 'kitchen',
    swatchHex: '#eee9df',
    secondaryHex: '#d7cfc2',
    tone: 'Warm',
    sheen: 'Satin',
    roughness: 0.46,
    metalness: 0.03,
    bumpScale: 0.024,
    tileSizeM: [0.6, 0.8],
    description: 'Classic recessed-panel shaker joinery painted in warm ivory satin.',
  },
] as const;

const FINISH_BY_ID = new Map<string, FinishSpec>(FINISH_CATALOG.map((f) => [f.id, f]));

export function surfaceToCategory(surface: FinishSurface): FinishCategory {
  if (surface === 'floor') return 'floor';
  if (surface === 'kitchen') return 'kitchen';
  return 'wall';
}

export function getFinishById(id: string): FinishSpec | undefined {
  return FINISH_BY_ID.get(id);
}

export function getFinishesForSurface(surface: FinishSurface): FinishSpec[] {
  const cat = surfaceToCategory(surface);
  return FINISH_CATALOG.filter((f) => f.category === cat);
}

export function isValidFinishForSurface(finishId: string, surface: FinishSurface): boolean {
  const spec = FINISH_BY_ID.get(finishId);
  if (!spec) return false;
  return spec.category === surfaceToCategory(surface);
}

export function isExteriorRoom(roomId: string): boolean {
  return roomId === 'terrace' || roomId === 'terrasse';
}
