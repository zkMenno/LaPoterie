/**
 * Runtime device performance profile for LaPoterie 3D.
 *
 * Four tiers, picked once at start:
 * - low:   phones, coarse pointer, <= 4 CPU cores or <= 4 GB RAM.
 * - mid:   laptops/desktops on an integrated GPU (Intel UHD/Iris, AMD "Radeon Graphics" APUs).
 *          Full-res ambient occlusion + MSAA + 2× resolution made these choppy (Dec 2026).
 * - high:  discrete GPUs we can't place, and any GPU the browser won't name.
 * - ultra: recent strong discrete GPUs (RTX 3060+, RX 6700+, Apple M Pro/Max/Ultra …).
 *          2× procedural texture resolution, 4096 px sun shadows, 16× anisotropic filtering.
 *
 * The tier sets the start state and the ceilings. The adaptive quality controller
 * (RenderQuality.tsx) then climbs or descends within them on the real frame rate,
 * aiming at a steady 60 fps or better: supersampling up to `maxSupersample` on high/ultra.
 * `?quality=high|standard` overrides the start state (support / testing).
 */

export type GpuTier = 'low' | 'mid' | 'high' | 'ultra';

export interface PerfProfile {
  readonly tier: GpuTier;
  /** True on phones, coarse-pointer devices, or low-core / low-RAM hardware (tier 'low'). */
  readonly isLowEnd: boolean;
  /** Start devicePixelRatio range passed to R3F <Canvas dpr={...}> (clamped to the screen). */
  readonly dpr: [number, number];
  /**
   * Ceiling for the controller, as a multiple of the screen's own pixel ratio. Above 1 renders
   * more pixels than the screen has (supersampling: smooth edges, no shimmer on fine lines).
   */
  readonly maxSupersample: number;
  /** Disable 4x MSAA on mobile tile GPUs to save fill-rate and framebuffer bandwidth. */
  readonly antialias: boolean;
  /** Directional sun shadow-map width & height in texels. */
  readonly shadowMapSize: number;
  /** R3F shadows prop: 'percentage' (PCFShadowMap) is much cheaper than PCFSoftShadowMap on mobile. */
  readonly shadowsProp: true | 'percentage';
  /** Resolution (px) for procedural hamlet ground CanvasTexture. */
  readonly groundTextureSize: number;
  /** Max resolution (px) for procedural house PBR CanvasTextures. */
  readonly proceduralTextureSize: number;
  /** Procedural textures are drawn at this multiple of their 512 px design size (ultra: 2). */
  readonly proceduralTextureScale: number;
  /** Max anisotropic filtering samples for procedural textures. */
  readonly anisotropy: number;
  /** Max simultaneous dynamic PointLights per house on this tier. */
  readonly maxPointLightsPerHouse: number;
  /** Whether to run continuous idle pool-water UV animation. */
  readonly animatePoolWater: boolean;
}

let cachedProfile: PerfProfile | null = null;

function detectLowEnd(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const narrowScreen = window.innerWidth <= 820;
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 8;
  const mem =
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory!
      : 8;

  return coarsePointer || narrowScreen || cores <= 4 || mem <= 4;
}

/** Integrated or software GPUs, by the WebGL renderer string. */
const INTEGRATED_GPU =
  /intel(?!.*\barc\b)|iris|uhd graphics|hd graphics|radeon\(tm\) graphics|radeon graphics|radeon vega|vega \d+ graphics|mali|adreno|powervr|swiftshader|llvmpipe|basic render/i;

/** Strong discrete GPUs (and Apple's bigger chips). Unknown names fall back to 'high'. */
const STRONG_GPU =
  /\brtx\s?(20[6-8]0|30[6-9]0|40[6-9]0|50[6-9]0|a\d{4})|\brx\s?(6[7-9]|7[7-9]|9[0-9])\d\d|radeon pro w\d|apple m\d+ (pro|max|ultra)|\barc(\(tm\))? a7\d\d/i;

/** The GPU's renderer string, or '' when the browser hides it. */
export function readGpuRenderer(): string {
  if (typeof document === 'undefined') return '';
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return '';
  }
}

export function classifyGpu(renderer: string): 'mid' | 'high' | 'ultra' {
  if (INTEGRATED_GPU.test(renderer)) return 'mid';
  if (STRONG_GPU.test(renderer)) return 'ultra';
  return 'high';
}

const PROFILES: Record<GpuTier, Omit<PerfProfile, 'tier'>> = {
  low: {
    isLowEnd: true,
    dpr: [1, 1.25],
    maxSupersample: 1,
    antialias: false,
    shadowMapSize: 1024,
    shadowsProp: 'percentage',
    groundTextureSize: 1024,
    proceduralTextureSize: 256,
    proceduralTextureScale: 1,
    anisotropy: 1,
    maxPointLightsPerHouse: 2,
    animatePoolWater: false,
  },
  // Integrated GPU: native MSAA instead of the post FX stack, and at most 1.25× resolution
  // (fill rate is the bottleneck). Fewer lit point lights: each one costs every pixel.
  mid: {
    isLowEnd: false,
    dpr: [1, 1.25],
    maxSupersample: 1,
    antialias: true,
    shadowMapSize: 2048,
    shadowsProp: 'percentage',
    groundTextureSize: 1536,
    proceduralTextureSize: 512,
    proceduralTextureScale: 1,
    anisotropy: 4,
    maxPointLightsPerHouse: 2,
    animatePoolWater: false,
  },
  // Desktop/laptop with a discrete GPU: the screen's real resolution (up to 2× on retina),
  // then supersampling up to 1.5× if the frame rate allows.
  high: {
    isLowEnd: false,
    dpr: [1, 2],
    maxSupersample: 1.5,
    antialias: true,
    shadowMapSize: 2048,
    shadowsProp: 'percentage',
    groundTextureSize: 1536,
    proceduralTextureSize: 512,
    proceduralTextureScale: 1,
    anisotropy: 8,
    maxPointLightsPerHouse: 3,
    animatePoolWater: false,
  },
  ultra: {
    isLowEnd: false,
    dpr: [1, 2],
    maxSupersample: 2,
    antialias: true,
    shadowMapSize: 4096,
    shadowsProp: 'percentage',
    groundTextureSize: 2048,
    proceduralTextureSize: 1024,
    proceduralTextureScale: 2,
    anisotropy: 16,
    maxPointLightsPerHouse: 4,
    animatePoolWater: false,
  },
};

export function profileForTier(tier: GpuTier): PerfProfile {
  return { tier, ...PROFILES[tier] };
}

/** The Graphics quality setting (per device). 'auto' = the hardware check below + live adapting. */
export type QualityChoice = 'auto' | GpuTier;
const CHOICE_KEY = 'lapoterie.graphicsQuality';
const CHOICES: readonly QualityChoice[] = ['auto', 'low', 'mid', 'high', 'ultra'];

export function getQualityChoice(): QualityChoice {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(CHOICE_KEY);
    return CHOICES.includes(v as QualityChoice) ? (v as QualityChoice) : 'auto';
  } catch {
    return 'auto';
  }
}

/**
 * Saves the choice for this device and returns whether it stuck (false in private mode or with
 * storage turned off). The caller reloads the page: textures and shadows are sized at start.
 */
export function saveQualityChoice(choice: QualityChoice): boolean {
  try {
    if (choice === 'auto') localStorage.removeItem(CHOICE_KEY);
    else localStorage.setItem(CHOICE_KEY, choice);
    return getQualityChoice() === choice;
  } catch {
    return false;
  }
}

let detected: { tier: GpuTier; gpu: string } | null = null;

/** Quick hardware check: phone/CPU/RAM signals, then the GPU name. Done once. */
export function detectHardware(): { tier: GpuTier; gpu: string } {
  if (!detected) {
    const gpu = readGpuRenderer();
    detected = { tier: detectLowEnd() ? 'low' : classifyGpu(gpu), gpu };
  }
  return detected;
}

export function getPerfProfile(): PerfProfile {
  if (cachedProfile) return cachedProfile;
  const choice = getQualityChoice();
  cachedProfile = profileForTier(choice === 'auto' ? detectHardware().tier : choice);
  return cachedProfile;
}

/** Supersampling of a fixed choice: High 1.25×, Ultra 1.5× the screen. */
const FIXED_SUPERSAMPLE: Partial<Record<GpuTier, number>> = { high: 1.25, ultra: 1.5 };

/**
 * Pixel ratio for a fixed High/Ultra choice and a canvas of `width` × `height` CSS pixels,
 * within ~15 M rendered pixels. Null for tiers without supersampling. AdaptiveQuality calls it
 * again whenever the canvas changes size (a small window maximised on a big screen).
 */
export function fixedChoiceDpr(tier: GpuTier, width: number, height: number): number | null {
  const factor = FIXED_SUPERSAMPLE[tier];
  if (!factor || typeof window === 'undefined') return null;
  const native = Math.min(2, window.devicePixelRatio || 1);
  const budget = Math.sqrt(15_000_000 / Math.max(1, width * height));
  return Number(Math.max(native, Math.min(native * factor, budget)).toFixed(2));
}

/** High and ultra: the post FX stack and the sharpest photo textures. */
export function isDesktopGpuTier(tier: GpuTier): boolean {
  return tier === 'high' || tier === 'ultra';
}
