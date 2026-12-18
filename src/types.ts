import type { Earthwork, Embankment } from '../server/lib/terrainHeight';

export interface UserProfile {
  id: number;
  username: string;
  email: string;
  altEmails?: string[];
  displayName: string;
  homeId: number;
  isAdmin: boolean;
  isSuperAdmin?: boolean;
  isCore?: boolean;
  eyeHeightM: number;
  walkSpeedMps: number;
  /** True until the user replaces a temporary/seeded password. */
  mustChangePassword?: boolean;
}

export interface SecretSettingStatus {
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  masked: string;
}

export interface AdminSettings {
  openRouterApiKey: SecretSettingStatus;
  openRouterModel: { value: string; source: 'admin' | 'env' | 'default' };
  tripoApiKey: SecretSettingStatus;
  meshyApiKey: SecretSettingStatus;
  brightDataApiKey: SecretSettingStatus;
  brightDataZone: { value: string; source: 'admin' | 'env' | 'default' };
  ai3dDailyCap: { value: number; source: 'admin' | 'env' | 'default' };
  activeAi3dProvider: 'tripo' | 'meshy' | null;
}

export interface AdminSettingsPatch {
  openRouterApiKey?: string | null;
  openRouterModel?: string | null;
  tripoApiKey?: string | null;
  meshyApiKey?: string | null;
  brightDataApiKey?: string | null;
  brightDataZone?: string | null;
  ai3dDailyCap?: number | null;
}

export interface OpenRouterModelOption {
  id: string;
  name: string;
  promptPerM: number | null;
  completionPerM: number | null;
  contextLength: number | null;
}

export interface OpenRouterModelsResponse {
  models: OpenRouterModelOption[];
  cached: boolean;
  fetchedAt: string | null;
  degraded: boolean;
}

export interface FamilyMember {
  id: number;
  displayName: string;
  homeId: number;
  eyeHeightM: number;
}

export interface Parcel {
  id: string;
  label: string;
  houseId: number;
  area_m2: number | null;
  points: [number, number][];
}

export interface DroneAlign {
  x: number;
  z: number;
  widthM: number;
  heightM: number;
  rotationDeg: number;
}

export interface DroneCapture {
  id: string;
  date: string;
  label: string;
  url: string;
  isSeeded?: boolean;
  align: DroneAlign;
}

export interface TerrainGrid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  step: number;
  cols: number;
  rows: number;
  heights: number[];
}

export interface TerrainData extends TerrainGrid {
  source: string;
  originLat: number;
  originLon: number;
  originElevationNGF: number;
  inner?: TerrainGrid;
  /** Retaining banks from site_context.json, attached by the server (server/lib/terrainHeight.ts). */
  embankments?: Embankment[];
  /** Hugelswales from the GardenLayer import, attached by the server. */
  earthworks?: Earthwork[];
}

/** One plant from the GardenLayer export (scripts/import-gardenlayer.mjs), in scene metres. */
export interface GardenPlanPlant {
  id: string;
  label: string;
  commonName: string;
  latin: string;
  status: 'planned' | 'bought' | 'on_land';
  sector: string | null;
  x: number;
  z: number;
  /** Crown radius from GardenLayer, m. */
  radiusM: number;
  /** Estimated height after ~10 years (or today, for plants already on the land), m. */
  heightM: number;
  form: 'tree' | 'shrub';
  evergreen: boolean;
  /** Summer foliage colour. */
  color: string;
  /** Set when position and size come from the drone photo instead of GardenLayer. */
  measured?: string;
}

/** A self-supporting lattice telecom mast (site_context.json `radioMasts`). */
export interface RadioMast {
  id: string;
  label: string;
  x: number;
  z: number;
  heightM: number;
  baseWidthM: number;
  topWidthM: number;
  /** Equipment cabinets: [x, z, rotationDeg]. */
  cabinets?: [number, number, number][];
  /** Fence corners around the compound. */
  fence?: [number, number][];
}

export interface GardenPlan {
  source: string;
  exportedOn: string;
  /** Rigid fit GardenLayer → scene (degrees, metres) and its residuals. */
  registration: { rotationDeg: number; shiftX: number; shiftZ: number; note: string };
  sectors: { name: string; points: [number, number][] }[];
  plants: GardenPlanPlant[];
  earthworks: Earthwork[];
}

export interface TreeItem {
  id: string;
  label: string;
  x: number;
  z: number;
  heightM: number;
  radiusM: number;
  /** 'shrub' = a small garden bush (hamlet trees only): drawn as a trunkless clump. */
  type: 'deciduous' | 'evergreen' | 'shrub';
  /** Crown shape. Default: conifer for evergreen, broadleaf for deciduous. Holm oak = evergreen + broadleaf. */
  form?: 'conifer' | 'broadleaf';
}

export interface NeighborBuilding {
  id: string;
  label: string;
  x: number;
  z: number;
  widthM: number;
  depthM: number;
  eaveHeightM: number;
  ridgeHeightM: number;
  rotationDeg: number;
  footprint?: [number, number][];
  roofType?: 'gable' | 'hip' | 'shed' | 'flat';
  roofMaterial?: 'terracotta' | 'fibercement' | 'slate' | 'metal';
  wallMaterial?: 'limestone' | 'render' | 'wood';
  usage?: string;
}

export interface WoodlandZone {
  id: string;
  nature: string;
  canopyType: 'deciduous' | 'evergreen' | 'mixed' | 'shrub';
  density: number;
  minHeightM: number;
  maxHeightM: number;
  points: [number, number][];
}

export interface HedgerowItem {
  id: string;
  points: [number, number][];
  widthM: number;
  heightM: number;
  evergreen: boolean;
  closed?: boolean;
}

export interface RoadSegment {
  id: string;
  name: string;
  surface: 'asphalt' | 'gravel' | 'track';
  widthM: number;
  points: [number, number][];
}

export interface LandCoverField {
  id: string;
  cropCode: string;
  category: 'wheat' | 'arable' | 'pasture' | 'alfalfa' | 'fallow';
  furrowAngleDeg: number;
  points: [number, number][];
}

export interface WaterBody {
  id: string;
  nature: string;
  points: [number, number][];
}

export interface RoomMeta {
  id: string;
  name: string;
  areaM2: number;
  vaulted?: boolean;
  bounds: [number, number, number, number]; // [minX, minZ, maxX, maxZ] in house local meters
  /** Builder finish for this room when no Finish Studio choice is saved (e.g. tiled shower-room walls). */
  defaultFinishes?: { floor?: string; walls?: string; accent_wall?: string; ceiling?: string };
}

export interface HouseOpening {
  wall: 'north' | 'south' | 'east' | 'west';
  offset: number;
  width: number;
  sill: number;
  height: number;
  kind: 'slider' | 'door' | 'entry' | 'window';
  /** Human label from the plan (e.g. "PF BSO 160×215"). */
  label?: string;
  /** -1 = lower coordinate jamb (-X or -Z), +1 = higher coordinate jamb (+X or +Z) */
  hingeEnd?: -1 | 1;
  /** Direction the door swings into (-1 = -Z/-X, +1 = +Z/+X) */
  swingSide?: -1 | 1;
  doorType?: 'hinged' | 'sliding' | 'half-glazed' | 'front-tierce';
  slideDir?: -1 | 1;
  /** Optional explicit glass pane count (e.g. 1 for 1.00 m single-leaf OB windows) */
  panes?: 1 | 2 | 3;
  /** Sliders: 'pocket-both' = 2 leaves that each slide into a cavity in the wall on its own side (galandage). */
  slideMode?: 'pocket-both';
  /** Entry doors: frame takes the wall's joinery paint (House 9: RAL 5015) instead of the entry-frame mesh. Build-time only. */
  paintedFrame?: boolean;
}

export interface InteriorWallDoor {
  offset: number;
  width: number;
  height?: number;
  hingeEnd?: -1 | 1;
  swingSide?: -1 | 1;
  doorType?: 'hinged' | 'sliding';
  slideDir?: -1 | 1;
  isOpenArch?: boolean;
  /** 'round' = semicircular top over the full width, apex at `height` (open arches only). */
  archTop?: 'round' | 'segment';
  /** 'segment' arches only: rise (m) from the springing line to the apex at `height`. */
  archRise?: number;
}

export interface InteriorWallSpec {
  id?: string;
  axis: 'x' | 'z';
  fixedCoord: number;
  minC: number;
  maxC: number;
  thickness: number;
  /** Wall height in metres (default: flat-ceiling height 2.50 m). Low walls still block walking. */
  height?: number;
  /** false = collision only (the visual is built elsewhere). */
  render?: boolean;
  note?: string;
  doors?: InteriorWallDoor[];
}

export interface HouseDimensions {
  mainWidth?: number;
  mainDepth?: number;
  totalWidth?: number;
  totalDepth?: number;
  bodyWidth?: number;
  bodyDepth?: number;
  bodyOffsetX?: number;
  bodyOffsetZ?: number;
  wallHeight: number;
  ridgeHeight?: number;
  /** House 9 main roof from the permit (see src/lib/house9Roof.ts). */
  roof?: { pitch?: number; buildUpM?: number; ridgeTopY?: number; eaveTopY?: number; note?: string };
  roofPitch?: number;
  wallThickness: number;
  intWallThickness?: number;
  atelier?: {
    width: number;
    depth: number;
    offsetZ: number;
    eaveHeight: number;
    ridgeHeight: number;
    /** Front/rear wall thickness (EXE-3: 0.255 m). Falls back to wallThickness. */
    wallThicknessNS?: number;
    /** Outer -X gable wall thickness (EXE-3: 0.336 m). Falls back to wallThickness. */
    wallThicknessW?: number;
  };
  /** Wooden beam carrying the edge of the flat kitchen/Entrée ceiling (House 9). */
  kitchenBeam?: { x: number; width: number; height: number; bottomY: number; minZ: number; maxZ: number };
  terrace?: {
    width: number;
    depth: number;
    offsetZ: number;
    roofHeight: number;
  };
}

export interface HouseMeta {
  id: number;
  name: string;
  address: string;
  parcels: string[];
  habitableAreaM2: number;
  annexAreaM2: number;
  estimatedElevations: boolean;
  estimatedNote?: string;
  placement: {
    x: number;
    z: number;
    yOffsetAboveTerrain: number;
    rotationDeg: number;
  };
  techOverlay?: {
    width: number;
    depth: number;
    offsetX: number;
    offsetZ: number;
    rotationDeg?: number;
  };
  dimensions?: HouseDimensions;
  openings?: HouseOpening[];
  interiorWalls?: InteriorWallSpec[];
  rooms: RoomMeta[];
  /** First 12 hex chars of the SHA-256 of house{id}.glb; cache-busts the model URL. */
  modelVersion?: string;
}

export interface SitePayload {
  siteConfig: {
    name: string;
    origin: { lat: number; lon: number; elevationNGF: number };
    parcels: Parcel[];
    droneCaptures: DroneCapture[];
  };
  terrain: TerrainData;
  siteContext: {
    radiusM?: number;
    trees: TreeItem[];
    neighbors: NeighborBuilding[];
    woodlands?: WoodlandZone[];
    hedgerows?: HedgerowItem[];
    roads?: RoadSegment[];
    fields?: LandCoverField[];
    water?: WaterBody[];
    gardenPlan?: GardenPlan;
    /** Trees on neighbours' land and field edges, drawn by the cheap hamlet renderer. */
    hamletTrees?: TreeItem[];
    radioMasts?: RadioMast[];
  };
  houses: HouseMeta[];
}

export type CameraMode = 'orbit' | 'walk' | 'plan2d';
export type AppMode = 'view' | 'design';

export type MountType = 'floor' | 'wall' | 'ceiling';
export type CeilingMount = 'flush' | 'pendant';
export type ItemStatus = 'Idea' | 'Approved' | 'Ordered' | 'Delivered';

export interface CatalogItem {
  id: string;
  name: string;
  category: string;
  store: string;
  mountType: MountType;
  ceilingMount: CeilingMount;
  defaultDropCm: number;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  priceEur: number;
  color: string;
  shape: string;
  isPlanar: boolean;
  imageUrl: string;
  productUrl: string;
  modelUrl?: string;
  modelRotationY?: number;
  isStarter: boolean;
}

export interface PlacedItem {
  id: number;
  homeId: number;
  catalogItemId: string | null;
  name: string;
  category: string;
  store: string;
  mountType: MountType;
  ceilingMount: CeilingMount;
  dropCm: number;
  roomId: string;
  roomName: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  color: string;
  shape: string;
  isPlanar: boolean;
  imageUrl: string;
  productUrl: string;
  modelUrl?: string;
  modelRotationY?: number;
  priceEur: number;
  status: ItemStatus;
  notes: string;
  isLocked: boolean;
  /** Mirrored left–right along the item's width axis (e.g. an L-sofa with the chaise on the other side). */
  mirrored?: boolean;
  placedById: number | null;
  placedByName: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type PlacedItemPatch = Partial<
  Pick<
    PlacedItem,
    | 'name'
    | 'category'
    | 'store'
    | 'mountType'
    | 'ceilingMount'
    | 'dropCm'
    | 'roomId'
    | 'roomName'
    | 'x'
    | 'y'
    | 'z'
    | 'rotationY'
    | 'widthCm'
    | 'depthCm'
    | 'heightCm'
    | 'color'
    | 'imageUrl'
    | 'productUrl'
    | 'modelUrl'
    | 'modelRotationY'
    | 'priceEur'
    | 'status'
    | 'notes'
    | 'isLocked'
    | 'mirrored'
  >
> & { version: number };

export interface SplatAlign {
  position: [number, number, number];
  rotationDeg: [number, number, number];
  scale: [number, number, number];
}

export interface SplatCapture {
  id: string;
  date: string;
  label: string;
  title?: string;
  filename?: string;
  format: 'spz' | 'splat' | 'ply';
  url: string;
  fileSizeBytes: number;
  sizeBytes?: number;
  align: SplatAlign;
  createdAt: string;
  updatedAt: string;
}

export type SplatGizmoMode = 'translate' | 'rotate' | 'scale';

export interface ImportStatus {
  openRouterEnabled: boolean;
  dailyCap: number;
  usedToday: number;
  remainingToday: number;
  provider: 'tripo' | 'meshy' | 'mock' | null;
  /** Price of one paid image-to-3D job (server constant AI3D_COST_EUR). */
  ai3dCostEur?: number;
}

export interface ImportDraft {
  name: string;
  category: string;
  store: string;
  mountType: MountType;
  ceilingMount: CeilingMount;
  defaultDropCm: number;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  priceEur: number;
  color: string;
  shape: string;
  isPlanar: boolean;
  imageUrl: string;
  productUrl: string;
  modelUrl: string;
  modelRotationY: number;
  articleNumber?: string;
  source: 'ikea-glb' | 'ikea-meta' | 'url-meta' | 'quick-paste' | 'glb-upload' | 'cache';
  notes?: string;
  checks?: ImportChecks;
}

export type ImportDimField = 'widthCm' | 'depthCm' | 'heightCm';

export interface ImportFieldVerdict {
  status: 'confirmed' | 'ask';
  value: number | null;
  source: '3d-model' | 'page-data' | 'ai-agree' | 'user' | 'none';
  candidates: number[];
  reason?: string;
}

/** Server cross-check result: sizes are only trusted when verified; the rest becomes questions. */
export interface ImportChecks {
  fields: Record<ImportDimField | 'priceEur', ImportFieldVerdict>;
  questions: Array<{ field: ImportDimField; prompt: string; options: number[] }>;
  models: Array<{ model: string; ok: boolean; error?: string }>;
  notes: string[];
}

export interface BulkParsedItem {
  articleNumber: string;
  name: string;
  quantity: number;
  unitPriceEur: number;
  category: string;
  mountType: MountType;
  shape: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  productUrl: string;
}

export interface Ai3dJob {
  id: string;
  homeId: number;
  provider: string;
  status: 'queued' | 'processing' | 'succeeded' | 'failed';
  modelUrl: string;
  error: string;
  countedTowardQuota: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CameraBookmark {
  id: string;
  homeId: number | null;
  title: string;
  description: string;
  posX: number;
  posY: number;
  posZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  sunMonth: number;
  sunHour: number;
  mode: CameraMode;
  sortOrder: number;
  isDefault: boolean;
  createdBy: number | null;
  createdByName: string;
  createdAt: string;
}

export interface CameraSnapshot {
  pos: [number, number, number];
  target: [number, number, number];
  mode: CameraMode;
}

export interface CameraFlightTarget {
  seq: number;
  pos: [number, number, number];
  target: [number, number, number];
  mode: CameraMode;
  durationMs?: number;
}

