import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { canEditHome } from '../auth.js';
import { loadFixturePlan, writeFixturePlan, type WallFixtureRow } from '../db.js';

/**
 * Sockets, switches, RJ45, outdoor IP55 sockets and taps (Menno 16/12: "let me edit and move the sockets and taps").
 * Everyone may read; only editors of that house (and the super admin) may change it. One row per plate; a group is a
 * multi-gang row (e.g. a double socket) that the client moves as one.
 */

const TYPES = new Set(['socket', 'ext_socket', 'tap', 'switch', 'rj45', 'shutter']);
/** The family may add these; switches, RJ45 and shutter switches exist only as Plan Electrique plates. */
const ADDABLE_TYPES = new Set(['socket', 'ext_socket', 'tap']);
const FACINGS = new Set(['+x', '-x', '+z', '-z']);
/** Fixtures may sit on outer walls and decks: house rooms' bounds plus this margin. */
const BOUNDS_MARGIN_M = 2;
const MAX_PLATES_PER_GROUP = 6;
const MAX_FIXTURES_PER_HOUSE = 600;

interface PlateIn {
  type?: unknown;
  x?: unknown;
  y?: unknown;
  z?: unknown;
  facing?: unknown;
  planKey?: unknown;
}

function serialize(r: WallFixtureRow) {
  return {
    id: r.id,
    homeId: r.home_id,
    groupId: r.group_id,
    gangIdx: r.gang_idx,
    type: r.type,
    x: r.x,
    y: r.y,
    z: r.z,
    facing: r.facing,
    planKey: r.plan_key,
    updatedAt: r.updated_at,
  };
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

const mm = (v: number) => Math.round(v * 1000) / 1000;

export function registerFixtureRoutes(app: FastifyInstance, db: DatabaseSync, rootDir: string): void {
  // House-local bounds per house, from the rooms in data/site/house*.json.
  const boundsCache = new Map<number, [number, number, number, number]>();
  const houseBounds = (homeId: number): [number, number, number, number] | null => {
    if (boundsCache.has(homeId)) return boundsCache.get(homeId)!;
    const file = path.join(rootDir, 'data', 'site', `house${homeId}.json`);
    if (!fs.existsSync(file)) return null;
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { rooms?: Array<{ bounds?: number[] }> };
    let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of doc.rooms ?? []) {
      if (!Array.isArray(r.bounds) || r.bounds.length !== 4) continue;
      b = [Math.min(b[0], r.bounds[0]), Math.min(b[1], r.bounds[1]), Math.max(b[2], r.bounds[2]), Math.max(b[3], r.bounds[3])];
    }
    if (!Number.isFinite(b[0])) return null;
    const m = BOUNDS_MARGIN_M;
    const out: [number, number, number, number] = [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
    boundsCache.set(homeId, out);
    return out;
  };

  const planKeys = new Map<number, Set<string>>();
  const planKeysFor = (homeId: number) => {
    if (!planKeys.has(homeId)) planKeys.set(homeId, new Set(loadFixturePlan(rootDir, homeId).map((p) => p.planKey)));
    return planKeys.get(homeId)!;
  };

  const listFor = (homeId: number) =>
    (db
      .prepare('SELECT * FROM wall_fixtures WHERE home_id = ? ORDER BY group_id, gang_idx, id')
      .all(homeId) as unknown as WallFixtureRow[]).map(serialize);

  const homeFrom = (v: unknown): 9 | 11 | null => {
    const n = Number(v);
    return n === 9 || n === 11 ? n : null;
  };

  /** Validate a plate list for a house; returns an error message or the clean plates. */
  const cleanPlates = (
    homeId: number,
    raw: unknown,
    replacingGroupId: string | null
  ): { error: string } | { plates: Required<{ type: string; x: number; y: number; z: number; facing: string; planKey: string }>[] } => {
    if (!Array.isArray(raw) || raw.length === 0) return { error: 'Send at least one plate' };
    if (raw.length > MAX_PLATES_PER_GROUP) return { error: `At most ${MAX_PLATES_PER_GROUP} plates in one group` };
    const b = houseBounds(homeId);
    if (!b) return { error: 'Unknown house' };
    const keys = planKeysFor(homeId);
    const out: { type: string; x: number; y: number; z: number; facing: string; planKey: string }[] = [];
    for (const p of raw as PlateIn[]) {
      if (typeof p?.type !== 'string' || !TYPES.has(p.type)) return { error: 'Unknown fixture type' };
      if (typeof p.facing !== 'string' || !FACINGS.has(p.facing)) return { error: 'Facing must be +x, -x, +z or -z' };
      if (!isNum(p.x) || !isNum(p.y) || !isNum(p.z)) return { error: 'Position must be numbers (metres)' };
      if (p.x < b[0] || p.x > b[2] || p.z < b[1] || p.z > b[3]) return { error: 'That spot is outside the house' };
      if (p.y < 0 || p.y > 3) return { error: 'Height must be between 0 and 300 cm' };
      let planKey = typeof p.planKey === 'string' && keys.has(p.planKey) ? p.planKey : '';
      if (planKey) {
        // One row per plan plate: a key already used by another group is dropped.
        const used = db
          .prepare('SELECT group_id FROM wall_fixtures WHERE home_id = ? AND plan_key = ? LIMIT 1')
          .get(homeId, planKey) as { group_id: string } | undefined;
        if (used && used.group_id !== replacingGroupId) planKey = '';
        if (out.some((o) => o.planKey === planKey)) planKey = '';
      }
      if (!planKey && !ADDABLE_TYPES.has(p.type)) return { error: 'Only sockets, outdoor sockets and taps can be added' };
      out.push({ type: p.type, x: mm(p.x), y: mm(p.y), z: mm(p.z), facing: p.facing, planKey });
    }
    return { plates: out };
  };

  const requireEditor = (req: FastifyRequest, reply: FastifyReply, homeId: number | null): boolean => {
    if (!req.user) {
      reply.code(401).send({ error: 'Sign in required' });
      return false;
    }
    if (homeId == null) {
      reply.code(400).send({ error: 'homeId must be 9 or 11' });
      return false;
    }
    if (!canEditHome(req.user, homeId)) {
      reply.code(403).send({ error: 'You can only change fixtures in your own house' });
      return false;
    }
    return true;
  };

  const insertGroup = (homeId: number, groupId: string, plates: { type: string; x: number; y: number; z: number; facing: string; planKey: string }[], userId: number) => {
    const ins = db.prepare(
      'INSERT INTO wall_fixtures (home_id, group_id, gang_idx, type, x, y, z, facing, plan_key, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    plates.forEach((p, i) => ins.run(homeId, groupId, i, p.type, p.x, p.y, p.z, p.facing, p.planKey, userId));
  };

  const tx = <T>(fn: () => T): T => {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  // Everyone (guests too): the fixtures of a house, plus its Plan Electrique for the "changed from plan" count.
  app.get('/api/fixtures', async (req, reply) => {
    const homeId = homeFrom((req.query as { home?: string }).home);
    if (homeId == null) return reply.code(400).send({ error: 'home must be 9 or 11' });
    return { fixtures: listFor(homeId), plan: loadFixturePlan(rootDir, homeId) };
  });

  // New group (add, duplicate, or undo of a delete).
  app.post('/api/fixtures', async (req, reply) => {
    const body = (req.body ?? {}) as { homeId?: unknown; plates?: unknown; groupId?: unknown };
    const homeId = homeFrom(body.homeId);
    if (!requireEditor(req, reply, homeId)) return;
    const clean = cleanPlates(homeId!, body.plates, null);
    if ('error' in clean) return reply.code(400).send({ error: clean.error });
    const count = db.prepare('SELECT COUNT(*) AS n FROM wall_fixtures WHERE home_id = ?').get(homeId!) as { n: number };
    if (count.n + clean.plates.length > MAX_FIXTURES_PER_HOUSE) return reply.code(400).send({ error: 'Too many fixtures in this house' });
    // Undo of a delete may bring its old group id back, if it is free.
    let groupId = typeof body.groupId === 'string' && /^[a-z0-9:-]{1,40}$/i.test(body.groupId) ? body.groupId : '';
    if (groupId) {
      const taken = db.prepare('SELECT 1 FROM wall_fixtures WHERE home_id = ? AND group_id = ?').get(homeId!, groupId);
      if (taken) groupId = '';
    }
    if (!groupId) groupId = `u-${crypto.randomBytes(5).toString('hex')}`;
    tx(() => insertGroup(homeId!, groupId, clean.plates, req.user!.id));
    return { groupId, fixtures: listFor(homeId!) };
  });

  // Move / change a group: its plates are replaced by the given ones (same group id).
  app.put('/api/fixtures/group/:groupId', async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    const body = (req.body ?? {}) as { homeId?: unknown; plates?: unknown };
    const homeId = homeFrom(body.homeId);
    if (!requireEditor(req, reply, homeId)) return;
    const exists = db.prepare('SELECT 1 FROM wall_fixtures WHERE home_id = ? AND group_id = ?').get(homeId!, groupId);
    if (!exists) return reply.code(404).send({ error: 'Fixture not found' });
    const clean = cleanPlates(homeId!, body.plates, groupId);
    if ('error' in clean) return reply.code(400).send({ error: clean.error });
    tx(() => {
      db.prepare('DELETE FROM wall_fixtures WHERE home_id = ? AND group_id = ?').run(homeId!, groupId);
      insertGroup(homeId!, groupId, clean.plates, req.user!.id);
    });
    return { groupId, fixtures: listFor(homeId!) };
  });

  app.delete('/api/fixtures/group/:groupId', async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    const homeId = homeFrom((req.query as { home?: string }).home);
    if (!requireEditor(req, reply, homeId)) return;
    const res = db.prepare('DELETE FROM wall_fixtures WHERE home_id = ? AND group_id = ?').run(homeId!, groupId);
    if (Number(res.changes) === 0) return reply.code(404).send({ error: 'Fixture not found' });
    return { fixtures: listFor(homeId!) };
  });

  // Put every fixture of the house back where Plan Electrique has it (user-added ones are removed).
  app.post('/api/fixtures/reset', async (req, reply) => {
    const homeId = homeFrom((req.body as { homeId?: unknown } | undefined)?.homeId);
    if (!requireEditor(req, reply, homeId)) return;
    tx(() => writeFixturePlan(db, rootDir, homeId!, req.user!.id));
    return { fixtures: listFor(homeId!) };
  });
}
