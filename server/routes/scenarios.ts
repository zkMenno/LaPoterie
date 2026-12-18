import { canEditHome } from '../auth.js';
import { canSeePrices, priceForHiddenEditor, redactScenarioPrices } from '../lib/pricePrivacy.js';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { DesignScenarioRow, PlacedItemRow } from '../db.js';
import {
  mapPlaced,
  sanitizeImageUrl,
  sanitizeModelUrl,
  sanitizeProductUrl,
  type PlacedItemDto,
} from './items.js';

export interface ScenarioItemSnapshot {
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
  mirrored?: boolean;
}

export interface DesignScenarioDto {
  id: number;
  homeId: number;
  name: string;
  description: string;
  itemCount: number;
  totalEur: number;
  items: ScenarioItemSnapshot[];
  createdBy: number | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScenarioDiffItem {
  name: string;
  category: string;
  store: string;
  roomName: string;
  priceEur: number;
  quantity: number;
  totalEur: number;
}

export interface ScenarioCompareResult {
  scenarioA: {
    id: number;
    homeId: number;
    name: string;
    description: string;
    itemCount: number;
    totalEur: number;
  };
  scenarioB: {
    id: number;
    homeId: number;
    name: string;
    description: string;
    itemCount: number;
    totalEur: number;
  };
  itemCountDelta: number;
  budgetDeltaEur: number;
  keptCount: number;
  added: ScenarioDiffItem[];
  removed: ScenarioDiffItem[];
}

interface ScenarioRowWithAuthor extends DesignScenarioRow {
  created_by_name?: string | null;
}

const VALID_MOUNT_TYPES = new Set(['floor', 'wall', 'ceiling']);
const VALID_CEILING_MOUNTS = new Set(['flush', 'pendant']);
const VALID_STATUSES = new Set(['Idea', 'Approved', 'Ordered', 'Delivered']);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function finiteOr(val: unknown, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function placedRowToSnapshot(r: PlacedItemRow): ScenarioItemSnapshot {
  return {
    catalogItemId: r.catalog_item_id ?? null,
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
  };
}

function parseScenarioItems(itemsJson: string): ScenarioItemSnapshot[] {
  try {
    const parsed = JSON.parse(itemsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((x) => {
        const mountType = VALID_MOUNT_TYPES.has(String(x.mountType))
          ? (String(x.mountType) as 'floor' | 'wall' | 'ceiling')
          : 'floor';
        const ceilingMount = VALID_CEILING_MOUNTS.has(String(x.ceilingMount))
          ? (String(x.ceilingMount) as 'flush' | 'pendant')
          : 'flush';
        const status = VALID_STATUSES.has(String(x.status))
          ? (String(x.status) as 'Idea' | 'Approved' | 'Ordered' | 'Delivered')
          : 'Idea';
        return {
          catalogItemId: typeof x.catalogItemId === 'string' && x.catalogItemId ? x.catalogItemId : null,
          name: String(x.name ?? 'Item').slice(0, 120),
          category: String(x.category ?? 'Custom').slice(0, 60),
          store: String(x.store ?? '').slice(0, 80),
          mountType,
          ceilingMount,
          dropCm: Math.max(0, Math.min(300, finiteOr(x.dropCm, 0))),
          roomId: String(x.roomId ?? '').slice(0, 80),
          roomName: String(x.roomName ?? '').slice(0, 80),
          x: Math.max(-50, Math.min(50, finiteOr(x.x, 0))),
          y: Math.max(-5, Math.min(10, finiteOr(x.y, 0.04))),
          z: Math.max(-50, Math.min(50, finiteOr(x.z, 0))),
          rotationY: finiteOr(x.rotationY, 0),
          widthCm: Math.max(5, Math.min(1000, finiteOr(x.widthCm, 80))),
          depthCm: Math.max(1, Math.min(1000, finiteOr(x.depthCm, 80))),
          heightCm: Math.max(1, Math.min(400, finiteOr(x.heightCm, 80))),
          color: /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(String(x.color ?? '')) ? String(x.color) : '#c8b8a6',
          shape: String(x.shape ?? 'box').slice(0, 40),
          isPlanar: Boolean(x.isPlanar),
          // Same URL rules as /api/items: restore takes snapshots from the request body, so an
          // editor must not be able to plant an outside model or image that every viewer loads.
          imageUrl: urlOrEmpty(sanitizeImageUrl(x.imageUrl)),
          productUrl: urlOrEmpty(sanitizeProductUrl(x.productUrl)),
          modelUrl: urlOrEmpty(sanitizeModelUrl(x.modelUrl)),
          modelRotationY: finiteOr(x.modelRotationY, 0),
          priceEur: Math.max(0, Math.min(1_000_000, finiteOr(x.priceEur, 0))),
          status,
          notes: String(x.notes ?? '').slice(0, 1000),
          isLocked: Boolean(x.isLocked),
          mirrored: x.mirrored === true,
        };
      });
  } catch {
    return [];
  }
}

function urlOrEmpty(check: { ok: true; value: string } | { ok: false; error: string }): string {
  return check.ok ? check.value : '';
}

function mapScenario(row: ScenarioRowWithAuthor): DesignScenarioDto {
  const items = parseScenarioItems(row.items_json);
  const totalEur = round2(items.reduce((acc, it) => acc + (it.priceEur || 0), 0));
  return {
    id: row.id,
    homeId: row.home_id,
    name: row.name,
    description: row.description,
    itemCount: items.length,
    totalEur,
    items,
    createdBy: row.created_by,
    createdByName: row.created_by_name ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function diffItemSignature(it: ScenarioItemSnapshot): string {
  const idPart = (it.catalogItemId || it.name).trim().toLowerCase();
  const namePart = it.name.trim().toLowerCase();
  const priceCents = Math.round((it.priceEur || 0) * 100);
  const dims = `${Math.round(it.widthCm)}x${Math.round(it.depthCm)}x${Math.round(it.heightCm)}`;
  return `${idPart}|${namePart}|${priceCents}|${dims}`;
}

export function compareScenarioItems(
  a: DesignScenarioDto,
  b: DesignScenarioDto
): ScenarioCompareResult {
  const countsA = new Map<string, { item: ScenarioItemSnapshot; count: number }>();
  const countsB = new Map<string, { item: ScenarioItemSnapshot; count: number }>();

  for (const it of a.items) {
    const sig = diffItemSignature(it);
    const existing = countsA.get(sig);
    if (existing) existing.count += 1;
    else countsA.set(sig, { item: it, count: 1 });
  }
  for (const it of b.items) {
    const sig = diffItemSignature(it);
    const existing = countsB.get(sig);
    if (existing) existing.count += 1;
    else countsB.set(sig, { item: it, count: 1 });
  }

  const allKeys = new Set<string>([...countsA.keys(), ...countsB.keys()]);
  const added: ScenarioDiffItem[] = [];
  const removed: ScenarioDiffItem[] = [];
  let keptCount = 0;

  for (const key of allKeys) {
    const entryA = countsA.get(key);
    const entryB = countsB.get(key);
    const cA = entryA?.count ?? 0;
    const cB = entryB?.count ?? 0;
    keptCount += Math.min(cA, cB);

    if (cB > cA && entryB) {
      const qty = cB - cA;
      added.push({
        name: entryB.item.name,
        category: entryB.item.category,
        store: entryB.item.store,
        roomName: entryB.item.roomName,
        priceEur: round2(entryB.item.priceEur),
        quantity: qty,
        totalEur: round2(entryB.item.priceEur * qty),
      });
    } else if (cA > cB && entryA) {
      const qty = cA - cB;
      removed.push({
        name: entryA.item.name,
        category: entryA.item.category,
        store: entryA.item.store,
        roomName: entryA.item.roomName,
        priceEur: round2(entryA.item.priceEur),
        quantity: qty,
        totalEur: round2(entryA.item.priceEur * qty),
      });
    }
  }

  added.sort((x, y) => y.totalEur - x.totalEur || x.name.localeCompare(y.name));
  removed.sort((x, y) => y.totalEur - x.totalEur || x.name.localeCompare(y.name));

  return {
    scenarioA: {
      id: a.id,
      homeId: a.homeId,
      name: a.name,
      description: a.description,
      itemCount: a.itemCount,
      totalEur: a.totalEur,
    },
    scenarioB: {
      id: b.id,
      homeId: b.homeId,
      name: b.name,
      description: b.description,
      itemCount: b.itemCount,
      totalEur: b.totalEur,
    },
    itemCountDelta: b.itemCount - a.itemCount,
    budgetDeltaEur: round2(b.totalEur - a.totalEur),
    keptCount,
    added,
    removed,
  };
}

function replaceHouseItems(
  db: DatabaseSync,
  homeId: number,
  snapshots: ScenarioItemSnapshot[],
  actor: { id: number; displayName: string }
): { previousItems: PlacedItemDto[]; deletedIds: number[]; insertedItems: PlacedItemDto[] } {
  const existingRows = db
    .prepare('SELECT * FROM placed_items WHERE home_id = ? ORDER BY id ASC')
    .all(homeId) as unknown as PlacedItemRow[];
  const previousItems = existingRows.map(mapPlaced);
  const deletedIds = existingRows.map((r) => r.id);

  // Check existing catalog IDs so FK constraint never fails if a custom catalog item was removed
  const validCatalogIds = new Set(
    (db.prepare('SELECT id FROM catalog_items').all() as Array<{ id: string }>).map((r) => r.id)
  );

  const insertStmt = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url,
      model_url, model_rotation_y, price_eur, status, notes,
      is_locked, mirrored, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM placed_items WHERE home_id = ?').run(homeId);
    for (const s of snapshots) {
      const safeCatalogId = s.catalogItemId && validCatalogIds.has(s.catalogItemId) ? s.catalogItemId : null;
      insertStmt.run(
        homeId,
        safeCatalogId,
        s.name,
        s.category,
        s.store,
        s.mountType,
        s.ceilingMount,
        s.dropCm,
        s.roomId,
        s.roomName,
        s.x,
        s.y,
        s.z,
        s.rotationY,
        s.widthCm,
        s.depthCm,
        s.heightCm,
        s.color,
        s.shape,
        s.isPlanar ? 1 : 0,
        s.imageUrl,
        s.productUrl,
        s.modelUrl,
        s.modelRotationY,
        s.priceEur,
        s.status,
        s.notes,
        s.isLocked ? 1 : 0,
        s.mirrored ? 1 : 0,
        actor.id,
        actor.displayName
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const insertedRows = db
    .prepare('SELECT * FROM placed_items WHERE home_id = ? ORDER BY id ASC')
    .all(homeId) as unknown as PlacedItemRow[];

  return {
    previousItems,
    deletedIds,
    insertedItems: insertedRows.map(mapPlaced),
  };
}

/**
 * House 11 (Menno, 16/12): two saved designs for the Coin télé, so the family can switch between them.
 * "Design A" = the Builder Plan (TV on the north wall). "Design B" = the same house with the TV corner
 * mirrored onto the south wall (z 2.75): TV + console on the south wall, corner sofa backed onto the north
 * wall; items facing ±X (the side table) stay put so the entrance stays clear. Seeded once per version, from the live layout.
 */
export function seedHouse11TvCornerDesigns(db: DatabaseSync): void {
  // v2 (16/12, feedback wave 2): re-seed both designs from the new layout (extendable dining table, coffee + side
  // table, art…). Otherwise applying the old v1 snapshot would put the removed 220 cm table and 2-seat sofa back.
  const flagKey = 'migration.house11_tv_corner_designs_v2_applied';
  const done = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (done?.value === '1') return;
  const NAME_A = 'Design A · TV on the north wall (Coin télé)';
  const NAME_B = 'Design B · TV on the south wall (Coin télé)';
  const exists = db.prepare('SELECT COUNT(*) AS n FROM design_scenarios WHERE home_id = 11 AND name = ?');
  const rows = db.prepare('SELECT * FROM placed_items WHERE home_id = 11 ORDER BY id ASC').all() as unknown as PlacedItemRow[];
  if (rows.length === 0) return;
  // Replace only the v1 seeds nobody has touched (system-created, never updated); a design the family edited stays.
  db.prepare(
    'DELETE FROM design_scenarios WHERE home_id = 11 AND created_by IS NULL AND updated_at = created_at AND name IN (?, ?)'
  ).run(NAME_A, NAME_B);
  const designA = rows.map(placedRowToSnapshot);
  // Coin télé spans z -0.85 (north) .. 2.75 (south): mirror z' = 1.9 - z and rotation r' = PI - r.
  // Items facing ±X (the east 2-seat sofa) stay where they are: mirrored, that sofa would sit in the
  // room's only opening (east side, z -0.85..0.64) and block the way in.
  const mirrorZ = -0.85 + 2.75;
  const norm = (r: number) => Math.round(Math.atan2(Math.sin(r), Math.cos(r)) * 10000) / 10000;
  // Mirrored, the corner sofa's chaise swaps from the west to the east side: the coffee table also mirrors in x
  // around the sofa centre, so it stays in front of the main seat instead of running into the chaise.
  const sofaX = designA.find((it) => it.roomId === 'coin-tele' && it.catalogItemId === 'sofa-corner')?.x;
  const designB = designA.map((it) => {
    if (it.roomId !== 'coin-tele') return it;
    const facesX = Math.abs(Math.abs(norm(it.rotationY)) - Math.PI / 2) < 0.01;
    if (facesX) return it;
    const x = it.catalogItemId === 'coffee-table' && sofaX !== undefined ? Math.round((2 * sofaX - it.x) * 1000) / 1000 : it.x;
    return { ...it, x, z: Math.round((mirrorZ - it.z) * 1000) / 1000, rotationY: norm(Math.PI - it.rotationY) };
  });
  const insert = db.prepare(
    'INSERT INTO design_scenarios (home_id, name, description, items_json, created_by) VALUES (11, ?, ?, ?, NULL)'
  );
  db.exec('BEGIN');
  try {
    if ((exists.get(NAME_A) as { n: number }).n === 0) {
      insert.run(NAME_A, 'Builder Plan: TV and console on the north wall, corner sofa with chaise on the west side.', JSON.stringify(designA));
    }
    if ((exists.get(NAME_B) as { n: number }).n === 0) {
      insert.run(NAME_B, 'TV and console on the south wall; corner sofa backed onto the north wall, chaise on the east side.', JSON.stringify(designB));
    }
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function registerScenarioRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  broadcast?: (event: string, data: unknown) => void
) {
  seedHouse11TvCornerDesigns(db);

  // List saved design scenarios (public read-only, filterable by homeId=9|11)
  app.get('/api/scenarios', async (req, reply) => {
    const q = (req.query ?? {}) as { homeId?: string };
    if (q.homeId !== undefined && q.homeId !== '') {
      const homeId = Number(q.homeId);
      if (homeId !== 9 && homeId !== 11) {
        return reply.code(400).send({ error: 'homeId must be 9 or 11' });
      }
      const rows = db
        .prepare(`
          SELECT s.*, u.display_name AS created_by_name
          FROM design_scenarios s
          LEFT JOIN users u ON u.id = s.created_by
          WHERE s.home_id = ?
          ORDER BY s.updated_at DESC, s.id DESC
        `)
        .all(homeId) as unknown as ScenarioRowWithAuthor[];
      return { scenarios: rows.map((r) => redactScenarioPrices(mapScenario(r), req.user)) };
    }

    const rows = db
      .prepare(`
        SELECT s.*, u.display_name AS created_by_name
        FROM design_scenarios s
        LEFT JOIN users u ON u.id = s.created_by
        ORDER BY s.home_id ASC, s.updated_at DESC, s.id DESC
      `)
      .all() as unknown as ScenarioRowWithAuthor[];
    return { scenarios: rows.map((r) => redactScenarioPrices(mapScenario(r), req.user)) };
  });

  // Compare two saved design scenarios (Option A vs Option B) — public read-only
  app.get('/api/scenarios/compare', async (req, reply) => {
    const q = (req.query ?? {}) as { a?: string; b?: string };
    const idA = Number(q.a);
    const idB = Number(q.b);
    if (!Number.isInteger(idA) || idA <= 0 || !Number.isInteger(idB) || idB <= 0) {
      return reply.code(400).send({ error: 'Both a and b must be valid scenario IDs' });
    }

    const rowA = db
      .prepare(`
        SELECT s.*, u.display_name AS created_by_name
        FROM design_scenarios s
        LEFT JOIN users u ON u.id = s.created_by
        WHERE s.id = ?
      `)
      .get(idA) as unknown as ScenarioRowWithAuthor | undefined;
    if (!rowA) return reply.code(404).send({ error: `Scenario ${idA} not found` });

    const rowB = db
      .prepare(`
        SELECT s.*, u.display_name AS created_by_name
        FROM design_scenarios s
        LEFT JOIN users u ON u.id = s.created_by
        WHERE s.id = ?
      `)
      .get(idB) as unknown as ScenarioRowWithAuthor | undefined;
    if (!rowB) return reply.code(404).send({ error: `Scenario ${idB} not found` });

    return compareScenarioItems(
      redactScenarioPrices(mapScenario(rowA), req.user),
      redactScenarioPrices(mapScenario(rowB), req.user)
    );
  });

  // Save current live house layout as a named scenario snapshot (strictly own house)
  app.post('/api/scenarios', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as { homeId?: unknown; name?: unknown; description?: unknown };
    const homeId = body.homeId !== undefined ? Number(body.homeId) : req.user.home_id;
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only save scenarios for House ${req.user.home_id}` });
    }

    const name = String(body.name ?? '').trim().slice(0, 120);
    if (!name) {
      return reply.code(400).send({ error: 'Scenario name is required' });
    }
    const description = String(body.description ?? '').trim().slice(0, 500);

    const liveRows = db
      .prepare('SELECT * FROM placed_items WHERE home_id = ? ORDER BY id ASC')
      .all(homeId) as unknown as PlacedItemRow[];
    const snapshots = liveRows.map(placedRowToSnapshot);
    const itemsJson = JSON.stringify(snapshots);

    const info = db
      .prepare(`
        INSERT INTO design_scenarios (home_id, name, description, items_json, created_by)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(homeId, name, description, itemsJson, req.user.id);

    const inserted = db
      .prepare(`
        SELECT s.*, u.display_name AS created_by_name
        FROM design_scenarios s
        LEFT JOIN users u ON u.id = s.created_by
        WHERE s.id = ?
      `)
      .get(Number(info.lastInsertRowid)) as unknown as ScenarioRowWithAuthor;

    return reply.code(201).send({ scenario: mapScenario(inserted) });
  });

  // Apply a saved scenario snapshot into live placed_items (strictly own house)
  app.post('/api/scenarios/:id/apply', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid scenario id' });
    }

    const existing = db
      .prepare('SELECT * FROM design_scenarios WHERE id = ?')
      .get(id) as unknown as DesignScenarioRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Scenario not found' });
    }
    if (!canEditHome(req.user, existing.home_id)) {
      return reply.code(403).send({ error: `You can only apply scenarios for House ${req.user.home_id}` });
    }

    const snapshots = parseScenarioItems(existing.items_json);
    const { previousItems, deletedIds, insertedItems } = replaceHouseItems(db, existing.home_id, snapshots, {
      id: req.user.id,
      displayName: req.user.display_name,
    });

    if (broadcast) {
      for (const delId of deletedIds) {
        broadcast('item_deleted', { id: delId, homeId: existing.home_id });
      }
      for (const dto of insertedItems) {
        broadcast('item_created', { item: dto });
      }
    }

    return {
      ok: true,
      scenarioId: existing.id,
      scenarioName: existing.name,
      homeId: existing.home_id,
      count: insertedItems.length,
      items: insertedItems,
      previousItems,
    };
  });

  // Restore a house layout snapshot (used for atomic Undo/Redo of scenario apply, strictly own house)
  app.post('/api/scenarios/restore', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as { homeId?: unknown; items?: unknown };
    const homeId = body.homeId !== undefined ? Number(body.homeId) : req.user.home_id;
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only restore layouts for House ${req.user.home_id}` });
    }
    if (!Array.isArray(body.items)) {
      return reply.code(400).send({ error: 'items array is required' });
    }
    if (body.items.length > 500) {
      return reply.code(400).send({ error: 'Too many items in layout snapshot' });
    }

    const parsedSnapshots = parseScenarioItems(JSON.stringify(body.items));
    // Restore takes items (and prices) from the client. An editor who can't see this house's prices
    // (super admin supporting another house) only holds redacted zeros: keep the house's own prices.
    const knownRows = canSeePrices(req.user, homeId)
      ? null
      : (db.prepare('SELECT catalog_item_id, name, price_eur FROM placed_items WHERE home_id = ?').all(homeId) as Array<{
          catalog_item_id: string | null;
          name: string;
          price_eur: number;
        }>);
    const snapshots = knownRows
      ? parsedSnapshots.map((sn) => ({ ...sn, priceEur: priceForHiddenEditor(db, homeId, sn.catalogItemId, sn.name, knownRows) }))
      : parsedSnapshots;
    const { deletedIds, insertedItems } = replaceHouseItems(db, homeId, snapshots, {
      id: req.user.id,
      displayName: req.user.display_name,
    });

    if (broadcast) {
      for (const delId of deletedIds) {
        broadcast('item_deleted', { id: delId, homeId });
      }
      for (const dto of insertedItems) {
        broadcast('item_created', { item: dto });
      }
    }

    return { ok: true, homeId, count: insertedItems.length, items: insertedItems };
  });

  // Delete a saved scenario (strictly own house)
  app.delete('/api/scenarios/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid scenario id' });
    }

    const existing = db
      .prepare('SELECT * FROM design_scenarios WHERE id = ?')
      .get(id) as unknown as DesignScenarioRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Scenario not found' });
    }
    if (!canEditHome(req.user, existing.home_id)) {
      return reply.code(403).send({ error: `You can only delete scenarios for House ${req.user.home_id}` });
    }

    db.prepare('DELETE FROM design_scenarios WHERE id = ?').run(id);
    return { ok: true, id, homeId: existing.home_id };
  });
}
