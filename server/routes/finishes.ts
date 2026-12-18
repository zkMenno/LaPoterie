import { canEditHome } from '../auth.js';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { RoomFinishRow } from '../db.js';

export type FinishSurface = 'floor' | 'walls' | 'accent_wall' | 'ceiling' | 'kitchen';

export interface RoomFinishDto {
  homeId: number;
  roomId: string;
  surface: FinishSurface;
  finishId: string;
  updatedBy: number | null;
  updatedAt: string;
}

const VALID_SURFACES = new Set<FinishSurface>(['floor', 'walls', 'accent_wall', 'ceiling', 'kitchen']);

export const FLOOR_FINISH_IDS = new Set([
  'floor-oak-natural',
  'floor-oak-herringbone',
  'floor-oak-nordic',
  'floor-travertine-light',
  'floor-limestone-honed',
  'floor-porcelain-greige',
  'floor-microcement-polished',
  'floor-terracotta-tomette',
]);

export const WALL_FINISH_IDS = new Set([
  'wall-ral-9010',
  'wall-chalk-white',
  'wall-linen-beige',
  'wall-limewash-sand',
  'wall-sage-matte',
  'wall-deep-eucalyptus',
  'wall-terracotta-clay',
  'wall-warm-charcoal',
  'wall-oak-slats',
  'wall-exposed-stone',
  'wall-plaster-greige',
  'wall-tile-zellige-white',
  'wall-tile-subway-white',
  'wall-tile-porcelain-greige',
]);

export const KITCHEN_FINISH_IDS = new Set([
  'kitchen-matte-cashmere',
  'kitchen-natural-oak',
  'kitchen-smoked-walnut',
  'kitchen-sage-lacquer',
  'kitchen-anthracite-matte',
  'kitchen-white-shaker',
]);

function isValidFinishForSurface(finishId: string, surface: FinishSurface): boolean {
  if (surface === 'floor') return FLOOR_FINISH_IDS.has(finishId);
  if (surface === 'kitchen') return KITCHEN_FINISH_IDS.has(finishId);
  return WALL_FINISH_IDS.has(finishId);
}

function loadHouseRoomIds(rootDir: string): Map<number, Set<string>> {
  const map = new Map<number, Set<string>>();
  for (const homeId of [9, 11]) {
    const p = path.join(rootDir, 'data/site', `house${homeId}.json`);
    const ids = new Set<string>();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { rooms?: Array<{ id: string }> };
      for (const r of parsed.rooms ?? []) {
        if (typeof r.id === 'string' && r.id) ids.add(r.id);
      }
    }
    map.set(homeId, ids);
  }
  return map;
}

function mapFinishRow(r: RoomFinishRow): RoomFinishDto {
  return {
    homeId: r.home_id,
    roomId: r.room_id,
    surface: r.surface,
    finishId: r.finish_id,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  };
}

export function registerFinishRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  opts: { rootDir: string; broadcast?: (event: string, data: unknown) => void }
): void {
  const validRoomsByHouse = loadHouseRoomIds(opts.rootDir);

  const listFinishes = (homeId: number | null): RoomFinishDto[] => {
    const rows = (
      homeId === 9 || homeId === 11
        ? db
            .prepare(
              'SELECT * FROM room_finishes WHERE home_id = ? ORDER BY room_id ASC, surface ASC'
            )
            .all(homeId)
        : db
            .prepare(
              'SELECT * FROM room_finishes ORDER BY home_id ASC, room_id ASC, surface ASC'
            )
            .all()
    ) as unknown as RoomFinishRow[];
    return rows.map(mapFinishRow);
  };

  // Public read-only endpoint so guests and family see chosen room finishes
  app.get('/api/finishes', async (req, reply) => {
    const query = (req.query ?? {}) as { homeId?: string };
    let homeId: number | null = null;
    if (query.homeId !== undefined && query.homeId !== '') {
      const parsed = Number(query.homeId);
      if (parsed !== 9 && parsed !== 11) {
        return reply.code(400).send({ error: 'homeId must be 9 or 11' });
      }
      homeId = parsed;
    }
    return { finishes: listFinishes(homeId) };
  });

  // Upsert one or more room finishes (strictly house-scoped authenticated editor)
  app.put('/api/finishes', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    const body = (req.body ?? {}) as {
      homeId?: unknown;
      roomId?: unknown;
      surface?: unknown;
      finishId?: unknown;
      entries?: Array<{ roomId?: unknown; surface?: unknown; finishId?: unknown }>;
    };

    const homeId = body.homeId !== undefined ? Number(body.homeId) : req.user.home_id;
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply
        .code(403)
        .send({ error: `You can only edit finishes for House ${req.user.home_id}` });
    }

    const validRooms = validRoomsByHouse.get(homeId) ?? new Set<string>();
    const rawEntries = Array.isArray(body.entries)
      ? body.entries
      : [{ roomId: body.roomId, surface: body.surface, finishId: body.finishId }];

    if (rawEntries.length === 0 || rawEntries.length > 60) {
      return reply.code(400).send({ error: 'Provide between 1 and 60 finish entries' });
    }

    const validated: Array<{ roomId: string; surface: FinishSurface; finishId: string }> = [];
    for (const entry of rawEntries) {
      const roomId = String(entry?.roomId ?? '').trim();
      const surface = String(entry?.surface ?? '').trim() as FinishSurface;
      const finishId = String(entry?.finishId ?? '').trim();

      if (!roomId || !validRooms.has(roomId)) {
        return reply.code(400).send({ error: `Invalid roomId "${roomId}" for House ${homeId}` });
      }
      if (!VALID_SURFACES.has(surface)) {
        return reply.code(400).send({ error: `Invalid surface "${surface}"` });
      }
      if (!finishId || !isValidFinishForSurface(finishId, surface)) {
        return reply
          .code(400)
          .send({ error: `Invalid finishId "${finishId}" for surface "${surface}"` });
      }
      validated.push({ roomId, surface, finishId });
    }

    const upsert = db.prepare(`
      INSERT INTO room_finishes (home_id, room_id, surface, finish_id, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(home_id, room_id, surface) DO UPDATE SET
        finish_id = excluded.finish_id,
        updated_by = excluded.updated_by,
        updated_at = datetime('now')
    `);

    db.exec('BEGIN');
    try {
      for (const item of validated) {
        upsert.run(homeId, item.roomId, item.surface, item.finishId, req.user.id);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const finishes = listFinishes(homeId);
    opts.broadcast?.('finishes_updated', { homeId, finishes });
    return { ok: true, homeId, finishes };
  });

  // Reset a single room (or single room surface) or entire house to builder defaults
  app.post('/api/finishes/reset', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    const body = (req.body ?? {}) as {
      homeId?: unknown;
      roomId?: unknown;
      surface?: unknown;
    };

    const homeId = body.homeId !== undefined ? Number(body.homeId) : req.user.home_id;
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply
        .code(403)
        .send({ error: `You can only reset finishes for House ${req.user.home_id}` });
    }

    const validRooms = validRoomsByHouse.get(homeId) ?? new Set<string>();
    const roomId = body.roomId !== undefined && body.roomId !== null && body.roomId !== ''
      ? String(body.roomId).trim()
      : null;
    const surface = body.surface !== undefined && body.surface !== null && body.surface !== ''
      ? (String(body.surface).trim() as FinishSurface)
      : null;

    if (roomId && !validRooms.has(roomId)) {
      return reply.code(400).send({ error: `Invalid roomId "${roomId}" for House ${homeId}` });
    }
    if (surface && !VALID_SURFACES.has(surface)) {
      return reply.code(400).send({ error: `Invalid surface "${surface}"` });
    }

    if (roomId && surface) {
      db.prepare('DELETE FROM room_finishes WHERE home_id = ? AND room_id = ? AND surface = ?').run(
        homeId,
        roomId,
        surface
      );
    } else if (roomId) {
      db.prepare('DELETE FROM room_finishes WHERE home_id = ? AND room_id = ?').run(homeId, roomId);
    } else if (surface) {
      db.prepare('DELETE FROM room_finishes WHERE home_id = ? AND surface = ?').run(homeId, surface);
    } else {
      db.prepare('DELETE FROM room_finishes WHERE home_id = ?').run(homeId);
    }

    const finishes = listFinishes(homeId);
    opts.broadcast?.('finishes_updated', { homeId, finishes });
    return { ok: true, homeId, roomId, surface, finishes };
  });
}
