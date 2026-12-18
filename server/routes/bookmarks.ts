import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { CameraBookmarkRow } from '../db.js';
import { isSuperAdmin } from '../auth.js';

type BookmarkRowWithAuthor = CameraBookmarkRow & {
  created_by_name?: string | null;
};

const VALID_MODES = new Set(['orbit', 'walk', 'plan2d'] as const);

function serializeBookmark(row: BookmarkRowWithAuthor) {
  return {
    id: row.id,
    homeId: row.home_id,
    title: row.title,
    description: row.description,
    posX: row.pos_x,
    posY: row.pos_y,
    posZ: row.pos_z,
    targetX: row.target_x,
    targetY: row.target_y,
    targetZ: row.target_z,
    sunMonth: row.sun_month,
    sunHour: row.sun_hour,
    mode: row.mode,
    sortOrder: row.sort_order,
    isDefault: Boolean(row.is_default),
    createdBy: row.created_by,
    createdByName: row.is_default ? 'Curated' : row.created_by_name || 'You',
    createdAt: row.created_at,
  };
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clampCoord(n: number): number {
  return Math.max(-500, Math.min(500, Math.round(n * 1000) / 1000));
}

function makeBookmarkId(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const rand = crypto.randomBytes(3).toString('hex');
  return slug ? `${slug}-${rand}` : `view-${rand}`;
}

export function registerBookmarkRoutes(app: FastifyInstance, db: DatabaseSync): void {
  const selectWithAuthor = `
    SELECT b.*, u.display_name AS created_by_name
    FROM camera_bookmarks b
    LEFT JOIN users u ON u.id = b.created_by
  `;

  // Curated views for everyone + the signed-in user's own views. Saved views are private to the
  // account that saved them (Menno, 16/12). Sorted by house: #9, #11, then the whole site.
  const visible = `(b.is_default = 1 OR b.created_by = ?)`;
  const order = `ORDER BY CASE b.home_id WHEN 9 THEN 0 WHEN 11 THEN 1 ELSE 2 END, b.is_default DESC, b.sort_order ASC, b.created_at ASC`;
  app.get('/api/bookmarks', async (req) => {
    const q = req.query as { homeId?: string };
    const homeIdNum = q.homeId ? Number(q.homeId) : null;
    const uid = req.user?.id ?? -1;
    const rows =
      homeIdNum === 9 || homeIdNum === 11
        ? (db
            .prepare(`${selectWithAuthor} WHERE ${visible} AND (b.home_id = ? OR b.home_id IS NULL) ${order}`)
            .all(uid, homeIdNum) as unknown as BookmarkRowWithAuthor[])
        : (db
            .prepare(`${selectWithAuthor} WHERE ${visible} ${order}`)
            .all(uid) as unknown as BookmarkRowWithAuthor[]);

    return { bookmarks: rows.map(serializeBookmark) };
  });

  // Public single-bookmark lookup for ?view=<id> deep links
  app.get('/api/bookmarks/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!id || id.length > 80 || !/^[a-zA-Z0-9_-]+$/.test(id)) {
      return reply.code(400).send({ error: 'Invalid bookmark ID' });
    }
    const row = db
      .prepare(`${selectWithAuthor} WHERE b.id = ?`)
      .get(id) as unknown as BookmarkRowWithAuthor | undefined;
    // A private view's link only works for its owner.
    if (!row || (!row.is_default && row.created_by !== (req.user?.id ?? -1))) {
      return reply.code(404).send({ error: 'Bookmark not found' });
    }
    return { bookmark: serializeBookmark(row) };
  });

  // Save current 3D camera + sun state as a new bookmark (logged-in users only)
  app.post('/api/bookmarks', async (req, reply) => {
    if (!req.user) {
      return reply.code(401).send({ error: 'Sign in required to save camera bookmarks' });
    }

    const body = (req.body ?? {}) as {
      homeId?: number | null;
      title?: string;
      description?: string;
      posX?: number;
      posY?: number;
      posZ?: number;
      targetX?: number;
      targetY?: number;
      targetZ?: number;
      sunMonth?: number;
      sunHour?: number;
      mode?: string;
    };

    const title = String(body.title ?? '').trim();
    const description = String(body.description ?? '').trim();
    if (!title || title.length > 80) {
      return reply.code(400).send({ error: 'Title is required (max 80 characters)' });
    }
    if (description.length > 300) {
      return reply.code(400).send({ error: 'Description max length is 300 characters' });
    }

    let homeId: number | null = null;
    if (body.homeId !== undefined && body.homeId !== null) {
      if (body.homeId !== 9 && body.homeId !== 11) {
        return reply.code(400).send({ error: 'homeId must be 9, 11, or null' });
      }
      homeId = body.homeId;
    }

    if (
      !isFiniteNum(body.posX) ||
      !isFiniteNum(body.posY) ||
      !isFiniteNum(body.posZ) ||
      !isFiniteNum(body.targetX) ||
      !isFiniteNum(body.targetY) ||
      !isFiniteNum(body.targetZ)
    ) {
      return reply.code(400).send({ error: 'Valid numeric camera position and target coordinates are required' });
    }

    const sunMonth = isFiniteNum(body.sunMonth)
      ? Math.max(1, Math.min(12, Math.round(body.sunMonth)))
      : 6;
    const sunHour = isFiniteNum(body.sunHour)
      ? Math.max(0, Math.min(23.95, Math.round(body.sunHour * 100) / 100))
      : 14.0;
    const mode =
      typeof body.mode === 'string' && VALID_MODES.has(body.mode as 'orbit' | 'walk' | 'plan2d')
        ? (body.mode as 'orbit' | 'walk' | 'plan2d')
        : 'orbit';

    const maxRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM camera_bookmarks')
      .get() as { m: number };
    const sortOrder = maxRow.m + 10;
    const id = makeBookmarkId(title);

    db.prepare(`
      INSERT INTO camera_bookmarks (
        id, home_id, title, description,
        pos_x, pos_y, pos_z, target_x, target_y, target_z,
        sun_month, sun_hour, mode, sort_order, is_default, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      id,
      homeId,
      title,
      description,
      clampCoord(body.posX),
      clampCoord(body.posY),
      clampCoord(body.posZ),
      clampCoord(body.targetX),
      clampCoord(body.targetY),
      clampCoord(body.targetZ),
      sunMonth,
      sunHour,
      mode,
      sortOrder,
      req.user.id
    );

    const created = db
      .prepare(`${selectWithAuthor} WHERE b.id = ?`)
      .get(id) as unknown as BookmarkRowWithAuthor;
    return reply.code(201).send({ bookmark: serializeBookmark(created) });
  });

  // Update own bookmark (title, description, sortOrder, homeId, sun, mode)
  app.patch('/api/bookmarks/:id', async (req, reply) => {
    if (!req.user) {
      return reply.code(401).send({ error: 'Sign in required' });
    }
    const { id } = req.params as { id: string };
    const existing = db
      .prepare('SELECT * FROM camera_bookmarks WHERE id = ?')
      .get(id) as unknown as CameraBookmarkRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Bookmark not found' });
    }
    const superAdmin = isSuperAdmin(req.user);
    if (existing.is_default && !superAdmin) {
      return reply.code(403).send({ error: 'Default bookmarks cannot be edited' });
    }
    if (!existing.is_default && existing.created_by !== req.user.id) {
      return reply.code(403).send({ error: 'You can only edit your own bookmarks' });
    }

    const body = (req.body ?? {}) as {
      title?: string;
      description?: string;
      homeId?: number | null;
      sunMonth?: number;
      sunHour?: number;
      mode?: string;
      sortOrder?: number;
    };

    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    const description =
      body.description !== undefined ? String(body.description).trim() : existing.description;
    if (!title || title.length > 80) {
      return reply.code(400).send({ error: 'Title is required (max 80 characters)' });
    }
    if (description.length > 300) {
      return reply.code(400).send({ error: 'Description max length is 300 characters' });
    }

    let homeId = existing.home_id;
    if (body.homeId !== undefined) {
      if (body.homeId !== null && body.homeId !== 9 && body.homeId !== 11) {
        return reply.code(400).send({ error: 'homeId must be 9, 11, or null' });
      }
      homeId = body.homeId;
    }

    const sunMonth =
      body.sunMonth !== undefined && isFiniteNum(body.sunMonth)
        ? Math.max(1, Math.min(12, Math.round(body.sunMonth)))
        : existing.sun_month;
    const sunHour =
      body.sunHour !== undefined && isFiniteNum(body.sunHour)
        ? Math.max(0, Math.min(23.95, Math.round(body.sunHour * 100) / 100))
        : existing.sun_hour;
    const mode =
      body.mode !== undefined && VALID_MODES.has(body.mode as 'orbit' | 'walk' | 'plan2d')
        ? (body.mode as 'orbit' | 'walk' | 'plan2d')
        : existing.mode;
    const sortOrder =
      body.sortOrder !== undefined && isFiniteNum(body.sortOrder)
        ? Math.round(body.sortOrder)
        : existing.sort_order;

    db.prepare(`
      UPDATE camera_bookmarks
      SET title = ?, description = ?, home_id = ?, sun_month = ?, sun_hour = ?, mode = ?, sort_order = ?
      WHERE id = ?
    `).run(title, description, homeId, sunMonth, sunHour, mode, sortOrder, id);

    const updated = db
      .prepare(`${selectWithAuthor} WHERE b.id = ?`)
      .get(id) as unknown as BookmarkRowWithAuthor;
    return { bookmark: serializeBookmark(updated) };
  });

  // Reorder user's own bookmarks (or any bookmarks for super admin)
  app.post('/api/bookmarks/reorder', async (req, reply) => {
    if (!req.user) {
      return reply.code(401).send({ error: 'Sign in required' });
    }
    const body = (req.body ?? {}) as { orderedIds?: unknown };
    if (!Array.isArray(body.orderedIds) || body.orderedIds.length === 0) {
      return reply.code(400).send({ error: 'orderedIds array is required' });
    }
    const ids = body.orderedIds.map((x) => String(x));
    const uniqueIds = new Set(ids);
    if (uniqueIds.size !== ids.length) {
      return reply.code(400).send({ error: 'orderedIds must not contain duplicates' });
    }

    const superAdmin = isSuperAdmin(req.user);
    const getStmt = db.prepare('SELECT id, is_default, created_by, sort_order FROM camera_bookmarks WHERE id = ?');
    const foundRows: Array<{ id: string; is_default: number; created_by: number | null; sort_order: number }> = [];

    for (const id of ids) {
      const row = getStmt.get(id) as
        | { id: string; is_default: number; created_by: number | null; sort_order: number }
        | undefined;
      if (!row) {
        return reply.code(404).send({ error: `Bookmark "${id}" not found` });
      }
      if (row.is_default ? !superAdmin : row.created_by !== req.user.id) {
        return reply.code(403).send({ error: 'You can only reorder your own bookmarks' });
      }
      foundRows.push(row);
    }

    // Preserve the slot values occupied by the reordered subset, assigned in the new order
    const sortedSlots = foundRows
      .map((r) => r.sort_order)
      .sort((a, b) => a - b);

    const updateStmt = db.prepare('UPDATE camera_bookmarks SET sort_order = ? WHERE id = ?');
    db.exec('BEGIN');
    try {
      for (let i = 0; i < ids.length; i++) {
        const nextOrder = sortedSlots[i] ?? (i + 1) * 10;
        updateStmt.run(nextOrder, ids[i]);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const allRows = db
      .prepare(`${selectWithAuthor} WHERE ${visible} ${order}`)
      .all(req.user.id) as unknown as BookmarkRowWithAuthor[];
    return { bookmarks: allRows.map(serializeBookmark) };
  });

  // Delete own non-default bookmark
  app.delete('/api/bookmarks/:id', async (req, reply) => {
    if (!req.user) {
      return reply.code(401).send({ error: 'Sign in required' });
    }
    const { id } = req.params as { id: string };
    const existing = db
      .prepare('SELECT * FROM camera_bookmarks WHERE id = ?')
      .get(id) as unknown as CameraBookmarkRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Bookmark not found' });
    }
    if (existing.is_default) {
      return reply.code(403).send({ error: 'Default bookmarks cannot be deleted' });
    }
    if (existing.created_by !== req.user.id) {
      return reply.code(403).send({ error: 'You can only delete your own bookmarks' });
    }

    db.prepare('DELETE FROM camera_bookmarks WHERE id = ?').run(id);
    return { ok: true, id };
  });
}
