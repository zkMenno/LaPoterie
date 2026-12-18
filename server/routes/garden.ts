import { canEditHome } from '../auth.js';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { GardenItemRow } from '../db.js';

export type GardenCategory = 'trees' | 'hedges_beds' | 'structures_lighting';
export type GardenGrowthRate = 'none' | 'slow' | 'medium' | 'fast';
export type GardenFoliageBehavior = 'evergreen' | 'deciduous' | 'seasonal_crop' | 'static';

export interface GardenSizeSpec {
  heightM: number;
  radiusM: number;
  widthM: number;
  depthM: number;
}

export interface GardenCatalogItem {
  id: string;
  name: string;
  frenchName: string;
  category: GardenCategory;
  renderKind: string;
  description: string;
  plantingSize: GardenSizeSpec;
  mature10YrSize: GardenSizeSpec;
  growthRate: GardenGrowthRate;
  foliageBehavior: GardenFoliageBehavior;
  emissiveAtNight: boolean;
  estimatedCostEur: number;
  foliageColor: string;
  winterColor: string;
  accentColor: string;
  trunkRatio: number;
}

export interface GardenItemDto {
  id: number;
  homeId: number;
  catalogId: string;
  label: string;
  x: number;
  z: number;
  rotationY: number;
  scale: number;
  plantedYearOffset: number;
  notes: string;
  updatedBy: number | null;
  updatedAt: string;
}

export interface GrowthInterpolatedSize extends GardenSizeSpec {
  progress: number;
  effectiveYears: number;
}

export function loadGardenCatalog(rootDir: string): GardenCatalogItem[] {
  const filePath = path.join(rootDir, 'data/catalog/garden-library.json');
  if (!fs.existsSync(filePath)) return [];
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as GardenCatalogItem[];
  return Array.isArray(raw) ? raw : [];
}

/**
 * Computes smoothly interpolated dimensions for a garden element at a given
 * future year offset (`simYears` in 0..10), respecting `plantedYearOffset`,
 * `growthRate`, and user `scale`.
 */
export function computeGardenGrowth(
  entry: Pick<GardenCatalogItem, 'plantingSize' | 'mature10YrSize' | 'growthRate'>,
  simYears: number,
  plantedYearOffset = 0,
  scale = 1
): GrowthInterpolatedSize {
  const safeScale = Number.isFinite(scale) ? Math.max(0.4, Math.min(2.5, scale)) : 1;
  const safeSim = Number.isFinite(simYears) ? Math.max(0, Math.min(10, simYears)) : 0;
  const safeOffset = Number.isFinite(plantedYearOffset) ? Math.max(-10, Math.min(10, plantedYearOffset)) : 0;
  const effectiveYears = Math.max(0, Math.min(10, safeSim - safeOffset));

  let progress = 0;
  if (entry.growthRate !== 'none') {
    const u = effectiveYears / 10;
    if (entry.growthRate === 'slow') {
      progress = Math.pow(u, 1.25);
    } else if (entry.growthRate === 'fast') {
      progress = 1 - Math.pow(1 - u, 2.0);
    } else {
      // medium
      progress = 1 - Math.pow(1 - u, 1.35);
    }
  }
  progress = Math.max(0, Math.min(1, progress));

  const lerp = (a: number, b: number) => a + (b - a) * progress;
  return {
    progress,
    effectiveYears,
    heightM: lerp(entry.plantingSize.heightM, entry.mature10YrSize.heightM) * safeScale,
    radiusM: lerp(entry.plantingSize.radiusM, entry.mature10YrSize.radiusM) * safeScale,
    widthM: lerp(entry.plantingSize.widthM, entry.mature10YrSize.widthM) * safeScale,
    depthM: lerp(entry.plantingSize.depthM, entry.mature10YrSize.depthM) * safeScale,
  };
}

function mapGardenRow(r: GardenItemRow): GardenItemDto {
  return {
    id: r.id,
    homeId: r.home_id,
    catalogId: r.catalog_id,
    label: r.label,
    x: r.x,
    z: r.z,
    rotationY: r.rotation_y,
    scale: r.scale,
    plantedYearOffset: r.planted_year_offset,
    notes: r.notes,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  };
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function registerGardenRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  rootDir: string,
  broadcast?: (event: string, data: unknown) => void
): void {
  const catalog = loadGardenCatalog(rootDir);
  const catalogById = new Map(catalog.map((c) => [c.id, c]));

  // Public read-only garden items + Charente garden catalog
  app.get('/api/garden', async (req) => {
    const q = (req.query ?? {}) as { homeId?: string };
    const homeFilter = q.homeId === '9' ? 9 : q.homeId === '11' ? 11 : null;
    const rows = (
      homeFilter
        ? db.prepare('SELECT * FROM garden_items WHERE home_id = ? ORDER BY id ASC').all(homeFilter)
        : db.prepare('SELECT * FROM garden_items ORDER BY id ASC').all()
    ) as unknown as GardenItemRow[];
    return {
      items: rows.map(mapGardenRow),
      catalog,
    };
  });

  // Create a placed garden item (strictly scoped to the authenticated user's house)
  app.post('/api/garden', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as {
      homeId?: number;
      catalogId?: string;
      label?: string;
      x?: number;
      z?: number;
      rotationY?: number;
      scale?: number;
      plantedYearOffset?: number;
      notes?: string;
    };

    const homeId = body.homeId !== undefined ? Number(body.homeId) : req.user.home_id;
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'Invalid homeId (must be 9 or 11)' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only edit House ${req.user.home_id} garden items` });
    }

    const catalogId = String(body.catalogId ?? '').trim();
    const catalogEntry = catalogById.get(catalogId);
    if (!catalogEntry) {
      return reply.code(400).send({ error: 'Unknown garden catalogId' });
    }

    const rawLabel = typeof body.label === 'string' ? body.label.trim() : '';
    const label = (rawLabel || catalogEntry.name).slice(0, 120);
    const x = clampNum(body.x, -160, 160, 0);
    const z = clampNum(body.z, -160, 160, 0);
    const rotationY = clampNum(body.rotationY, -Math.PI * 4, Math.PI * 4, 0);
    const scale = clampNum(body.scale, 0.4, 2.5, 1);
    const plantedYearOffset = clampNum(body.plantedYearOffset, -10, 10, 0);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    const result = db
      .prepare(
        `INSERT INTO garden_items (
          home_id, catalog_id, label, x, z, rotation_y, scale,
          planted_year_offset, notes, updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .run(homeId, catalogId, label, x, z, rotationY, scale, plantedYearOffset, notes, req.user.id);

    const created = db
      .prepare('SELECT * FROM garden_items WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as GardenItemRow;
    const dto = mapGardenRow(created);
    broadcast?.('garden_created', { item: dto });
    return reply.code(201).send({ item: dto });
  });

  // Update a placed garden item (strictly scoped to the owning house)
  app.patch('/api/garden/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const id = Number((req.params as { id?: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid garden item id' });
    }

    const existing = db
      .prepare('SELECT * FROM garden_items WHERE id = ?')
      .get(id) as unknown as GardenItemRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Garden item not found' });
    }
    if (!canEditHome(req.user, existing.home_id)) {
      return reply.code(403).send({ error: `You can only edit House ${req.user.home_id} garden items` });
    }

    const body = (req.body ?? {}) as {
      label?: string;
      x?: number;
      z?: number;
      rotationY?: number;
      scale?: number;
      plantedYearOffset?: number;
      notes?: string;
    };

    const label =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 120)
        : existing.label;
    const x = body.x !== undefined ? clampNum(body.x, -160, 160, existing.x) : existing.x;
    const z = body.z !== undefined ? clampNum(body.z, -160, 160, existing.z) : existing.z;
    const rotationY =
      body.rotationY !== undefined
        ? clampNum(body.rotationY, -Math.PI * 4, Math.PI * 4, existing.rotation_y)
        : existing.rotation_y;
    const scale =
      body.scale !== undefined ? clampNum(body.scale, 0.4, 2.5, existing.scale) : existing.scale;
    const plantedYearOffset =
      body.plantedYearOffset !== undefined
        ? clampNum(body.plantedYearOffset, -10, 10, existing.planted_year_offset)
        : existing.planted_year_offset;
    const notes =
      typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : existing.notes;

    db.prepare(
      `UPDATE garden_items
       SET label = ?, x = ?, z = ?, rotation_y = ?, scale = ?,
           planted_year_offset = ?, notes = ?, updated_by = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(label, x, z, rotationY, scale, plantedYearOffset, notes, req.user.id, id);

    const updated = db
      .prepare('SELECT * FROM garden_items WHERE id = ?')
      .get(id) as unknown as GardenItemRow;
    const dto = mapGardenRow(updated);
    broadcast?.('garden_updated', { item: dto });
    return { item: dto };
  });

  // Delete a placed garden item (strictly scoped to the owning house)
  app.delete('/api/garden/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const id = Number((req.params as { id?: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid garden item id' });
    }

    const existing = db
      .prepare('SELECT * FROM garden_items WHERE id = ?')
      .get(id) as unknown as GardenItemRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Garden item not found' });
    }
    if (!canEditHome(req.user, existing.home_id)) {
      return reply.code(403).send({ error: `You can only delete House ${req.user.home_id} garden items` });
    }

    db.prepare('DELETE FROM garden_items WHERE id = ?').run(id);
    broadcast?.('garden_deleted', { id, homeId: existing.home_id });
    return { ok: true, id, homeId: existing.home_id };
  });
}
