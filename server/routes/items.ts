import { canEditHome } from '../auth.js';
import { canSeePrices, priceForHiddenEditor, redactItemPrice, type PriceViewer } from '../lib/pricePrivacy.js';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import { resetStarterLayoutForHouse, type CatalogItemRow, type PlacedItemRow } from '../db.js';

const MOUNT_TYPES = new Set(['floor', 'wall', 'ceiling']);
const CEILING_MOUNTS = new Set(['flush', 'pendant']);
const STATUSES = new Set(['Idea', 'Approved', 'Ordered', 'Delivered']);
const SHAPES = new Set([
  'box',
  'sofa',
  'corner_sofa',
  'chair',
  'table',
  'bed',
  'cabinet',
  'shelf',
  'kitchen_base',
  'rug',
  'frame',
  'mirror',
  'tv',
  'floor_lamp',
  'pendant',
  'flush_light',
]);

const MAX_IMAGE_DATA_URL_LEN = 700_000; // ~500 KB binary

export interface CatalogItemDto {
  id: string;
  name: string;
  category: string;
  store: string;
  mountType: 'floor' | 'wall' | 'ceiling';
  ceilingMount: 'flush' | 'pendant';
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
  isStarter: boolean;
}

export interface PlacedItemDto {
  id: number;
  homeId: number;
  catalogItemId: string | null;
  name: string;
  category: string;
  store: string;
  mountType: 'floor' | 'wall' | 'ceiling';
  ceilingMount: 'flush' | 'pendant';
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
  modelUrl: string;
  modelRotationY: number;
  priceEur: number;
  status: 'Idea' | 'Approved' | 'Ordered' | 'Delivered';
  notes: string;
  isLocked: boolean;
  mirrored: boolean;
  placedById: number | null;
  placedByName: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export function mapCatalog(r: CatalogItemRow): CatalogItemDto {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    store: r.store,
    mountType: r.mount_type,
    ceilingMount: r.ceiling_mount,
    defaultDropCm: r.default_drop_cm,
    widthCm: r.width_cm,
    depthCm: r.depth_cm,
    heightCm: r.height_cm,
    priceEur: r.price_eur,
    color: r.color,
    shape: r.shape,
    isPlanar: Boolean(r.is_planar),
    imageUrl: r.image_url,
    productUrl: r.product_url,
    modelUrl: r.model_url ?? '',
    modelRotationY: r.model_rotation_y ?? 0,
    isStarter: Boolean(r.is_starter),
  };
}

export function mapPlaced(r: PlacedItemRow): PlacedItemDto {
  return {
    id: r.id,
    homeId: r.home_id,
    catalogItemId: r.catalog_item_id,
    name: r.name,
    category: r.category,
    store: r.store,
    mountType: r.mount_type,
    ceilingMount: r.ceiling_mount,
    dropCm: r.drop_cm,
    roomId: r.room_id,
    roomName: r.room_name,
    x: r.x,
    y: r.y,
    z: r.z,
    rotationY: r.rotation_y,
    widthCm: r.width_cm,
    depthCm: r.depth_cm,
    heightCm: r.height_cm,
    color: r.color,
    shape: r.shape,
    isPlanar: Boolean(r.is_planar),
    imageUrl: r.image_url,
    productUrl: r.product_url,
    modelUrl: r.model_url ?? '',
    modelRotationY: r.model_rotation_y ?? 0,
    priceEur: r.price_eur,
    status: r.status,
    notes: r.notes,
    isLocked: Boolean(r.is_locked),
    mirrored: Boolean(r.mirrored),
    placedById: r.placed_by_id,
    placedByName: r.placed_by_name,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeColor(val: unknown, fallback = '#c8b8a6'): string {
  const s = String(val ?? '').trim();
  if (/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(s)) return s;
  return fallback;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (
    h === '::1' ||
    h === '::' ||
    h.startsWith('fe80:') ||
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('::ffff:')
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
  return false;
}

export function sanitizeProductUrl(val: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = String(val ?? '').trim();
  if (!s) return { ok: true, value: '' };
  if (s.length > 1000) return { ok: false, error: 'Product URL is too long' };
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Product URL must use http:// or https://' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'Product URL must not contain credentials' };
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return { ok: false, error: 'Product URL must point to a public website' };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: 'Invalid Product URL' };
  }
}

export function sanitizeImageUrl(val: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = String(val ?? '').trim();
  if (!s) return { ok: true, value: '' };
  if (
    (/^\/protected\/(models|drone|overlays)\/[a-zA-Z0-9._-]+$/.test(s) ||
      /^\/uploads\/small\/thumbs\/[a-zA-Z0-9._-]+$/.test(s)) &&
    !s.includes('..')
  ) {
    return { ok: true, value: s };
  }
  // Bundled wall art (public/art, scripts/generate-wall-art.py) used by the starter layouts.
  if (/^\/art\/[a-z0-9-]+\.(jpg|png|webp)$/.test(s)) {
    return { ok: true, value: s };
  }
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) {
    if (s.length > MAX_IMAGE_DATA_URL_LEN) {
      return { ok: false, error: 'Image is too large (max ~500 KB)' };
    }
    return { ok: true, value: s };
  }
  return { ok: false, error: 'Only local uploaded images (PNG/JPEG/WebP) are supported' };
}

export function sanitizeModelUrl(val: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = String(val ?? '').trim();
  if (!s) return { ok: true, value: '' };
  if (/^\/(uploads\/small\/models|protected\/models)\/[a-zA-Z0-9._-]+\.glb$/.test(s)) {
    return { ok: true, value: s };
  }
  return { ok: false, error: 'Only local sanitized .glb models are supported' };
}

const MAX_SSE_CLIENTS = 60;
const MAX_SSE_PER_IP = 10;
const MAX_SSE_BACKPRESSURE_BYTES = 256 * 1024;

export function registerItemRoutes(app: FastifyInstance, db: DatabaseSync): {
  broadcast: (event: string, data: unknown) => void;
} {
  const sseClients = new Map<ServerResponse, { ip: string; viewer: PriceViewer }>();

  const dropClient = (res: ServerResponse) => {
    sseClients.delete(res);
    try {
      if (!res.writableEnded) res.end();
    } catch {
      // ignore
    }
  };

  const broadcast = (event: string, data: unknown) => {
    const shared = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const item = (data as { item?: { homeId?: unknown; priceEur?: unknown } } | null)?.item;
    const hasPrice = Boolean(item && typeof item.homeId === 'number' && typeof item.priceEur === 'number');
    for (const [res, client] of Array.from(sseClients.entries())) {
      // Placed-item prices are per house: redact them per listener.
      const payload = hasPrice
        ? `event: ${event}\ndata: ${JSON.stringify({
            ...(data as object),
            item: redactItemPrice(item as { homeId: number; priceEur: number }, client.viewer),
          })}\n\n`
        : shared;
      if (res.destroyed || res.writableEnded || res.writableLength > MAX_SSE_BACKPRESSURE_BYTES) {
        dropClient(res);
        continue;
      }
      try {
        res.write(payload);
      } catch {
        dropClient(res);
      }
    }
  };

  const heartbeat = setInterval(() => {
    for (const res of Array.from(sseClients.keys())) {
      if (res.destroyed || res.writableEnded || res.writableLength > MAX_SSE_BACKPRESSURE_BYTES) {
        dropClient(res);
        continue;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        dropClient(res);
      }
    }
  }, 25_000);
  heartbeat.unref();

  app.addHook('onClose', async () => {
    clearInterval(heartbeat);
    for (const res of Array.from(sseClients.keys())) {
      dropClient(res);
    }
    sseClients.clear();
  });

  // Public read-only catalog (starter library + user-created custom items)
  app.get('/api/catalog', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const rows = db
      .prepare('SELECT * FROM catalog_items ORDER BY is_starter DESC, category ASC, name ASC')
      .all() as unknown as CatalogItemRow[];
    return { items: rows.map(mapCatalog) };
  });

  // Create a custom catalog item (logged-in users only)
  app.post('/api/catalog', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 80) {
      return reply.code(400).send({ error: 'Item name is required (max 80 chars)' });
    }

    const mountType = String(body.mountType ?? 'floor');
    if (!MOUNT_TYPES.has(mountType)) {
      return reply.code(400).send({ error: 'Invalid mountType' });
    }
    const ceilingMount = String(body.ceilingMount ?? 'flush');
    if (!CEILING_MOUNTS.has(ceilingMount)) {
      return reply.code(400).send({ error: 'Invalid ceilingMount' });
    }

    const urlCheck = sanitizeProductUrl(body.productUrl);
    if (!urlCheck.ok) return reply.code(400).send({ error: urlCheck.error });

    const imgCheck = sanitizeImageUrl(body.imageUrl);
    if (!imgCheck.ok) return reply.code(400).send({ error: imgCheck.error });

    const modelCheck = sanitizeModelUrl(body.modelUrl);
    if (!modelCheck.ok) return reply.code(400).send({ error: modelCheck.error });

    const id = `custom-${crypto.randomBytes(6).toString('hex')}`;
    const category = String(body.category ?? 'Custom').trim().slice(0, 40) || 'Custom';
    const store = String(body.store ?? '').trim().slice(0, 60);
    const widthCm = clampNum(body.widthCm, 5, 1000, 100);
    const depthCm = clampNum(body.depthCm, 1, 1000, 60);
    const heightCm = clampNum(body.heightCm, 1, 500, 80);
    const defaultDropCm = clampNum(body.defaultDropCm, 0, 400, ceilingMount === 'pendant' ? 90 : 0);
    const priceEur = clampNum(body.priceEur, 0, 1_000_000, 0);
    const color = sanitizeColor(body.color);
    const isPlanar = Boolean(body.isPlanar);
    const requestedShape = String(body.shape ?? (isPlanar ? (mountType === 'wall' ? 'frame' : 'rug') : 'box'));
    const shape = SHAPES.has(requestedShape) ? requestedShape : 'box';
    const modelRotationY = clampNum(body.modelRotationY, -Math.PI * 4, Math.PI * 4, 0);

    db.prepare(`
      INSERT INTO catalog_items (
        id, name, category, store, mount_type, ceiling_mount, default_drop_cm,
        width_cm, depth_cm, height_cm, price_eur, color, shape, is_planar,
        image_url, product_url, model_url, model_rotation_y, is_starter, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      id,
      name,
      category,
      store,
      mountType,
      ceilingMount,
      defaultDropCm,
      widthCm,
      depthCm,
      heightCm,
      priceEur,
      color,
      shape,
      isPlanar ? 1 : 0,
      imgCheck.value,
      urlCheck.value,
      modelCheck.value,
      modelRotationY,
      req.user.id
    );

    const created = db.prepare('SELECT * FROM catalog_items WHERE id = ?').get(id) as unknown as CatalogItemRow;
    const dto = mapCatalog(created);
    broadcast('catalog_created', { item: dto });
    return reply.code(201).send({ item: dto });
  });

  // Public read-only list of placed items across both houses (optional ?homeId=9|11)
  app.get('/api/items', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const query = (req.query ?? {}) as { homeId?: string };
    const homeId = query.homeId ? Number(query.homeId) : null;
    const rows = (
      homeId === 9 || homeId === 11
        ? db.prepare('SELECT * FROM placed_items WHERE home_id = ? ORDER BY id ASC').all(homeId)
        : db.prepare('SELECT * FROM placed_items ORDER BY home_id ASC, id ASC').all()
    ) as unknown as PlacedItemRow[];
    return { items: rows.map((r) => redactItemPrice(mapPlaced(r), req.user)) };
  });

  // Live SSE sync stream so partners editing the same house stay in sync
  app.get('/api/items/stream', async (req, reply) => {
    const ip = req.ip || 'unknown';
    let ipCount = 0;
    for (const client of sseClients.values()) {
      if (client.ip === ip) ipCount++;
    }
    if (sseClients.size >= MAX_SSE_CLIENTS || ipCount >= MAX_SSE_PER_IP) {
      return reply.code(429).send({ error: 'Too many live sync connections' });
    }

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex',
    });
    res.write(': connected\n\n');
    sseClients.set(res, { ip, viewer: req.user });
    const cleanup = () => {
      sseClients.delete(res);
    };
    req.raw.on('close', cleanup);
    res.on('error', cleanup);
  });

  // Place a new item (strictly requires login + own house)
  app.post('/api/items', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const homeId = Number(body.homeId);
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only place items in House ${req.user.home_id}` });
    }

    const name = String(body.name ?? '').trim();
    if (!name || name.length > 100) {
      return reply.code(400).send({ error: 'Item name is required (max 100 chars)' });
    }

    const mountType = String(body.mountType ?? 'floor');
    if (!MOUNT_TYPES.has(mountType)) {
      return reply.code(400).send({ error: 'Invalid mountType' });
    }
    const ceilingMount = String(body.ceilingMount ?? 'flush');
    if (!CEILING_MOUNTS.has(ceilingMount)) {
      return reply.code(400).send({ error: 'Invalid ceilingMount' });
    }
    const status = String(body.status ?? 'Idea');
    if (!STATUSES.has(status)) {
      return reply.code(400).send({ error: 'Invalid status' });
    }

    const urlCheck = sanitizeProductUrl(body.productUrl);
    if (!urlCheck.ok) return reply.code(400).send({ error: urlCheck.error });

    const imgCheck = sanitizeImageUrl(body.imageUrl);
    if (!imgCheck.ok) return reply.code(400).send({ error: imgCheck.error });

    const modelCheck = sanitizeModelUrl(body.modelUrl);
    if (!modelCheck.ok) return reply.code(400).send({ error: modelCheck.error });

    let catalogItemId: string | null = body.catalogItemId ? String(body.catalogItemId).trim() : null;
    if (catalogItemId) {
      const exists = db.prepare('SELECT id FROM catalog_items WHERE id = ?').get(catalogItemId);
      if (!exists) catalogItemId = null;
    }

    const category = String(body.category ?? 'Custom').trim().slice(0, 40) || 'Custom';
    const store = String(body.store ?? '').trim().slice(0, 80);
    const roomId = String(body.roomId ?? '').trim().slice(0, 60);
    const roomName = String(body.roomName ?? '').trim().slice(0, 60);
    const x = clampNum(body.x, -40, 40, 0);
    const y = clampNum(body.y, -2, 10, 0.04);
    const z = clampNum(body.z, -40, 40, 0);
    const rotationY = clampNum(body.rotationY, -Math.PI * 4, Math.PI * 4, 0);
    const modelRotationY = clampNum(body.modelRotationY, -Math.PI * 4, Math.PI * 4, 0);
    const widthCm = clampNum(body.widthCm, 5, 1000, 100);
    const depthCm = clampNum(body.depthCm, 1, 1000, 60);
    const heightCm = clampNum(body.heightCm, 1, 500, 80);
    const dropCm = clampNum(body.dropCm, 0, 400, 0);
    // An editor who can't see this house's prices (super admin supporting another house) only holds
    // redacted zeros: take the house's own price for this item instead (see pricePrivacy.ts).
    const priceEur = canSeePrices(req.user, homeId)
      ? clampNum(body.priceEur, 0, 1_000_000, 0)
      : priceForHiddenEditor(db, homeId, catalogItemId, name);
    const color = sanitizeColor(body.color);
    const requestedShape = String(body.shape ?? 'box');
    const shape = SHAPES.has(requestedShape) ? requestedShape : 'box';
    const isPlanar = Boolean(body.isPlanar) ? 1 : 0;
    const notes = String(body.notes ?? '').trim().slice(0, 1000);
    const mirrored = body.mirrored === true ? 1 : 0;

    const res = db.prepare(`
      INSERT INTO placed_items (
        home_id, catalog_item_id, name, category, store,
        mount_type, ceiling_mount, drop_cm, room_id, room_name,
        x, y, z, rotation_y, width_cm, depth_cm, height_cm,
        color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
        status, notes, is_locked, mirrored, placed_by_id, placed_by_name, version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1)
    `).run(
      homeId,
      catalogItemId,
      name,
      category,
      store,
      mountType,
      ceilingMount,
      dropCm,
      roomId,
      roomName,
      x,
      y,
      z,
      rotationY,
      widthCm,
      depthCm,
      heightCm,
      color,
      shape,
      isPlanar,
      imgCheck.value,
      urlCheck.value,
      modelCheck.value,
      modelRotationY,
      priceEur,
      status,
      notes,
      mirrored,
      req.user.id,
      req.user.display_name
    );

    const created = db
      .prepare('SELECT * FROM placed_items WHERE id = ?')
      .get(res.lastInsertRowid) as unknown as PlacedItemRow;
    const dto = mapPlaced(created);
    broadcast('item_created', { item: dto });
    return reply.code(201).send({ item: dto });
  });

  // Update a placed item (optimistic locking + strict own-house isolation)
  app.patch('/api/items/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid item id' });
    }

    const existing = db.prepare('SELECT * FROM placed_items WHERE id = ?').get(id) as unknown as PlacedItemRow | undefined;
    if (!existing) return reply.code(404).send({ error: 'Item not found' });

    if (!canEditHome(req.user, existing.home_id)) {
      return reply.code(403).send({ error: `You can only edit items in House ${req.user.home_id}` });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const clientVersion = typeof body.version === 'number' ? body.version : Number(body.version);
    if (!Number.isInteger(clientVersion) || clientVersion !== existing.version) {
      return reply.code(409).send({
        error: 'Item was updated by another partner. Reloading latest version.',
        item: mapPlaced(existing),
      });
    }

    const nextLocked = typeof body.isLocked === 'boolean' ? (body.isLocked ? 1 : 0) : existing.is_locked;
    const nextMirrored = typeof body.mirrored === 'boolean' ? (body.mirrored ? 1 : 0) : (existing.mirrored ?? 0);
    const isSpatialChange =
      body.x !== undefined ||
      body.y !== undefined ||
      body.z !== undefined ||
      body.rotationY !== undefined ||
      body.widthCm !== undefined ||
      body.depthCm !== undefined ||
      body.heightCm !== undefined ||
      body.dropCm !== undefined ||
      (body.mountType !== undefined && String(body.mountType) !== existing.mount_type) ||
      (body.ceilingMount !== undefined && String(body.ceilingMount) !== existing.ceiling_mount) ||
      nextMirrored !== (existing.mirrored ?? 0);

    if (existing.is_locked === 1 && nextLocked === 1 && isSpatialChange) {
      return reply.code(423).send({ error: 'Item is locked. Unlock it before moving or resizing.' });
    }

    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!name || name.length > 100) {
      return reply.code(400).send({ error: 'Item name is required (max 100 chars)' });
    }

    const mountType = body.mountType !== undefined ? String(body.mountType) : existing.mount_type;
    if (!MOUNT_TYPES.has(mountType)) return reply.code(400).send({ error: 'Invalid mountType' });

    const ceilingMount = body.ceilingMount !== undefined ? String(body.ceilingMount) : existing.ceiling_mount;
    if (!CEILING_MOUNTS.has(ceilingMount)) return reply.code(400).send({ error: 'Invalid ceilingMount' });

    const status = body.status !== undefined ? String(body.status) : existing.status;
    if (!STATUSES.has(status)) return reply.code(400).send({ error: 'Invalid status' });

    let productUrl = existing.product_url;
    if (body.productUrl !== undefined) {
      const check = sanitizeProductUrl(body.productUrl);
      if (!check.ok) return reply.code(400).send({ error: check.error });
      productUrl = check.value;
    }

    let imageUrl = existing.image_url;
    if (body.imageUrl !== undefined) {
      const check = sanitizeImageUrl(body.imageUrl);
      if (!check.ok) return reply.code(400).send({ error: check.error });
      imageUrl = check.value;
    }

    let modelUrl = existing.model_url ?? '';
    if (body.modelUrl !== undefined) {
      const check = sanitizeModelUrl(body.modelUrl);
      if (!check.ok) return reply.code(400).send({ error: check.error });
      modelUrl = check.value;
    }

    const category = body.category !== undefined ? String(body.category).trim().slice(0, 40) || existing.category : existing.category;
    const store = body.store !== undefined ? String(body.store).trim().slice(0, 80) : existing.store;
    const roomId = body.roomId !== undefined ? String(body.roomId).trim().slice(0, 60) : existing.room_id;
    const roomName = body.roomName !== undefined ? String(body.roomName).trim().slice(0, 60) : existing.room_name;
    const x = body.x !== undefined ? clampNum(body.x, -40, 40, existing.x) : existing.x;
    const y = body.y !== undefined ? clampNum(body.y, -2, 10, existing.y) : existing.y;
    const z = body.z !== undefined ? clampNum(body.z, -40, 40, existing.z) : existing.z;
    const rotationY = body.rotationY !== undefined ? clampNum(body.rotationY, -Math.PI * 4, Math.PI * 4, existing.rotation_y) : existing.rotation_y;
    const modelRotationY = body.modelRotationY !== undefined ? clampNum(body.modelRotationY, -Math.PI * 4, Math.PI * 4, existing.model_rotation_y ?? 0) : (existing.model_rotation_y ?? 0);
    const widthCm = body.widthCm !== undefined ? clampNum(body.widthCm, 5, 1000, existing.width_cm) : existing.width_cm;
    const depthCm = body.depthCm !== undefined ? clampNum(body.depthCm, 1, 1000, existing.depth_cm) : existing.depth_cm;
    const heightCm = body.heightCm !== undefined ? clampNum(body.heightCm, 1, 500, existing.height_cm) : existing.height_cm;
    const dropCm = body.dropCm !== undefined ? clampNum(body.dropCm, 0, 400, existing.drop_cm) : existing.drop_cm;
    // An editor who can't see this house's prices only holds a redacted 0: keep the stored price.
    const priceEur =
      body.priceEur !== undefined && canSeePrices(req.user, existing.home_id)
        ? clampNum(body.priceEur, 0, 1_000_000, existing.price_eur)
        : existing.price_eur;
    const color = body.color !== undefined ? sanitizeColor(body.color, existing.color) : existing.color;
    const notes = body.notes !== undefined ? String(body.notes).trim().slice(0, 1000) : existing.notes;

    const updateRes = db.prepare(`
      UPDATE placed_items
      SET name = ?, category = ?, store = ?, mount_type = ?, ceiling_mount = ?, drop_cm = ?,
          room_id = ?, room_name = ?, x = ?, y = ?, z = ?, rotation_y = ?,
          width_cm = ?, depth_cm = ?, height_cm = ?, color = ?,
          image_url = ?, product_url = ?, model_url = ?, model_rotation_y = ?, price_eur = ?, status = ?, notes = ?,
          is_locked = ?, mirrored = ?, version = version + 1, updated_at = datetime('now')
      WHERE id = ? AND version = ?
    `).run(
      name,
      category,
      store,
      mountType,
      ceilingMount,
      dropCm,
      roomId,
      roomName,
      x,
      y,
      z,
      rotationY,
      widthCm,
      depthCm,
      heightCm,
      color,
      imageUrl,
      productUrl,
      modelUrl,
      modelRotationY,
      priceEur,
      status,
      notes,
      nextLocked,
      nextMirrored,
      id,
      clientVersion
    );

    if (updateRes.changes === 0) {
      const latest = db.prepare('SELECT * FROM placed_items WHERE id = ?').get(id) as unknown as PlacedItemRow | undefined;
      return reply.code(409).send({
        error: 'Item was updated by another partner. Reloading latest version.',
        item: latest ? mapPlaced(latest) : null,
      });
    }

    const updated = db.prepare('SELECT * FROM placed_items WHERE id = ?').get(id) as unknown as PlacedItemRow;
    const dto = mapPlaced(updated);
    broadcast('item_updated', { item: dto });
    return { item: dto };
  });

  // Delete a placed item (strictly own house + unlocked)
  app.delete('/api/items/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid item id' });
    }

    const existing = db.prepare('SELECT * FROM placed_items WHERE id = ?').get(id) as unknown as PlacedItemRow | undefined;
    if (!existing) return reply.code(404).send({ error: 'Item not found' });

    if (!canEditHome(req.user, existing.home_id)) {
      return reply.code(403).send({ error: `You can only delete items in House ${req.user.home_id}` });
    }
    if (existing.is_locked === 1) {
      return reply.code(423).send({ error: 'Item is locked. Unlock it before deleting.' });
    }

    const delRes = db.prepare('DELETE FROM placed_items WHERE id = ? AND is_locked = 0').run(id);
    if (delRes.changes === 0) {
      return reply.code(423).send({ error: 'Item is locked. Unlock it before deleting.' });
    }
    broadcast('item_deleted', { id, homeId: existing.home_id });
    return { ok: true, id, homeId: existing.home_id };
  });

  // Reset a house's placed items back to the builder-plan starter layout (strictly authenticated editor for that house)
  app.post('/api/items/reset-starter-layout', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as { homeId?: unknown };
    const homeId = body.homeId !== undefined ? Number(body.homeId) : req.user.home_id;
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only reset the layout for House ${req.user.home_id}` });
    }

    const { deletedIds, items } = resetStarterLayoutForHouse(db, homeId, {
      placedById: req.user.id,
      placedByName: req.user.display_name,
    });

    for (const id of deletedIds) {
      broadcast('item_deleted', { id, homeId });
    }
    const dtos = items.map(mapPlaced);
    for (const dto of dtos) {
      broadcast('item_created', { item: dto });
    }

    return { ok: true, homeId, count: dtos.length, items: dtos };
  });

  return { broadcast };
}
