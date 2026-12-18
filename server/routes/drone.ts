import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import type { DroneCaptureRow } from '../db.js';

// Keep libvips memory usage predictable inside the 512 MB Arm64 container.
sharp.cache(false);
sharp.concurrency(1);

const MAX_UPLOAD_BYTES = 40 * 1024 * 1024; // 40 MB raw input cap
const MAX_DIMENSION_PX = 2048;

export interface SerializedDroneCapture {
  id: string;
  date: string;
  label: string;
  url: string;
  isSeeded: boolean;
  align: {
    x: number;
    z: number;
    widthM: number;
    heightM: number;
    rotationDeg: number;
  };
}

export function serializeDroneCapture(row: DroneCaptureRow): SerializedDroneCapture {
  return {
    id: row.id,
    date: row.captured_date,
    label: row.label,
    url: row.url,
    isSeeded: Boolean(row.is_seeded),
    align: {
      x: row.align_x,
      z: row.align_z,
      widthM: row.align_width_m,
      heightM: row.align_height_m,
      rotationDeg: row.align_rotation_deg,
    },
  };
}

export function listDroneCaptures(db: DatabaseSync): SerializedDroneCapture[] {
  const rows = db
    .prepare('SELECT * FROM drone_captures ORDER BY captured_date ASC, created_at ASC')
    .all() as unknown as DroneCaptureRow[];
  return rows.map(serializeDroneCapture);
}

function detectImageMagic(filePath: string): 'jpeg' | 'png' | null {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(8);
    const bytesRead = fs.readSync(fd, buf, 0, 8, 0);
    // JPEG: FF D8 FF
    if (bytesRead >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'jpeg';
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytesRead >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return 'png';
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseFiniteNumber(val: unknown, fallback: number, min: number, max: number): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function safeUnlink(p: string | null): void {
  if (!p) return;
  try {
    fs.unlinkSync(p);
  } catch {
    // Ignore ENOENT / already deleted
  }
}

export function registerDroneRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  uploadsRoot: string
): void {
  const tmpDir = path.join(uploadsRoot, '.tmp');
  const droneDir = path.join(uploadsRoot, 'small', 'drone');
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(droneDir, { recursive: true });

  // Public read-only list of all drone captures (seeded + uploaded)
  app.get('/api/drone', async () => {
    return { captures: listDroneCaptures(db) };
  });

  // Public read-only file serving for optimized uploaded drone JPEGs
  app.get('/api/drone/files/:filename', async (req, reply) => {
    const { filename } = req.params as { filename: string };
    if (!filename || filename.includes('..') || !/^[a-zA-Z0-9._-]+\.jpg$/.test(filename)) {
      return reply.code(400).send({ error: 'Invalid filename' });
    }
    const baseDir = path.resolve(droneDir);
    const fullPath = path.resolve(baseDir, filename);
    if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      return reply.code(404).send({ error: 'Drone photo not found' });
    }
    reply.header('Content-Type', 'image/jpeg');
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(fullPath));
  });

  // Admin-only streaming upload: writes to /data/uploads/.tmp/ -> magic-byte check -> sharp 2048px JPEG -> /data/uploads/small/drone/
  app.post('/api/drone', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    if (!req.user.is_admin) return reply.code(403).send({ error: 'Admin only' });

    if (!req.isMultipart()) {
      return reply.code(400).send({ error: 'Multipart form-data required' });
    }

    let tmpPath: string | null = null;
    let destPath: string | null = null;
    let fileTruncated = false;
    const fields: Record<string, string> = {};

    try {
      const parts = req.parts({
        limits: {
          fileSize: MAX_UPLOAD_BYTES,
          files: 1,
          fields: 20,
        },
      });

      for await (const part of parts) {
        if (part.type === 'file') {
          if (tmpPath) {
            // Drain any extra file stream
            part.file.resume();
            continue;
          }
          tmpPath = path.join(tmpDir, `drone-${crypto.randomUUID()}.upload`);
          await pipeline(part.file, fs.createWriteStream(tmpPath));
          if (part.file.truncated) {
            fileTruncated = true;
          }
        } else {
          fields[part.fieldname] = String(part.value ?? '').trim();
        }
      }

      if (fileTruncated) {
        return reply.code(413).send({ error: 'File too large (max 40 MB)' });
      }
      if (!tmpPath || !fs.existsSync(tmpPath)) {
        return reply.code(400).send({ error: 'Drone photo file is required' });
      }

      const stat = fs.statSync(tmpPath);
      if (stat.size === 0) {
        return reply.code(400).send({ error: 'Uploaded file is empty' });
      }

      // Magic-byte JPEG / PNG validation
      const magic = detectImageMagic(tmpPath);
      if (!magic) {
        return reply
          .code(400)
          .send({ error: 'Invalid image file: only JPEG and PNG images are supported' });
      }

      const capturedDate = fields.date || fields.capturedDate || '';
      if (!isValidIsoDate(capturedDate)) {
        return reply.code(400).send({ error: 'Valid capture date (YYYY-MM-DD) is required' });
      }

      const label = (fields.label || '').trim();
      if (!label || label.length > 120) {
        return reply.code(400).send({ error: 'Label is required (max 120 characters)' });
      }

      // Default alignment inherits from the latest existing capture so new waypoint shots start close
      const latest = db
        .prepare('SELECT * FROM drone_captures ORDER BY captured_date DESC, created_at DESC LIMIT 1')
        .get() as unknown as DroneCaptureRow | undefined;

      const defaultAlign = latest
        ? {
            x: latest.align_x,
            z: latest.align_z,
            widthM: latest.align_width_m,
            heightM: latest.align_height_m,
            rotationDeg: latest.align_rotation_deg,
          }
        : { x: -6.78, z: -26.85, widthM: 199.78, heightM: 149.83, rotationDeg: -6.84 };

      const alignX = parseFiniteNumber(fields.x, defaultAlign.x, -500, 500);
      const alignZ = parseFiniteNumber(fields.z, defaultAlign.z, -500, 500);
      const alignWidthM = parseFiniteNumber(fields.widthM, defaultAlign.widthM, 10, 1000);
      const alignHeightM = parseFiniteNumber(fields.heightM, defaultAlign.heightM, 10, 1000);
      const alignRotationDeg = parseFiniteNumber(
        fields.rotationDeg,
        defaultAlign.rotationDeg,
        -360,
        360
      );

      if (
        alignX === null ||
        alignZ === null ||
        alignWidthM === null ||
        alignHeightM === null ||
        alignRotationDeg === null
      ) {
        return reply.code(400).send({ error: 'Invalid alignment values' });
      }

      const id = `${capturedDate.slice(0, 7)}-${crypto.randomBytes(3).toString('hex')}`;
      const filename = `${id}.jpg`;
      destPath = path.join(droneDir, filename);

      try {
        await sharp(tmpPath, { limitInputPixels: 100_000_000 })
          .rotate()
          .resize({
            width: MAX_DIMENSION_PX,
            height: MAX_DIMENSION_PX,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .jpeg({ quality: 84, mozjpeg: true })
          .toFile(destPath);
      } catch {
        safeUnlink(destPath);
        destPath = null;
        return reply.code(400).send({ error: 'Could not decode image file' });
      }

      const url = `/api/drone/files/${filename}`;
      db.prepare(`
        INSERT INTO drone_captures (
          id, captured_date, label, url, filename,
          align_x, align_z, align_width_m, align_height_m, align_rotation_deg,
          is_seeded, uploaded_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        id,
        capturedDate,
        label,
        url,
        filename,
        alignX,
        alignZ,
        alignWidthM,
        alignHeightM,
        alignRotationDeg,
        req.user.id
      );

      const created = db
        .prepare('SELECT * FROM drone_captures WHERE id = ?')
        .get(id) as unknown as DroneCaptureRow;

      // Keep destPath now that DB insert succeeded
      destPath = null;
      return reply.code(201).send({ capture: serializeDroneCapture(created) });
    } catch (err) {
      safeUnlink(destPath);
      const code = (err as { code?: string })?.code;
      if (code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({ error: 'File too large (max 40 MB)' });
      }
      throw err;
    } finally {
      safeUnlink(tmpPath);
    }
  });

  // Admin-only PATCH to save alignment (x, z, widthM, heightM, rotationDeg) and optional label/date
  app.patch('/api/drone/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    if (!req.user.is_admin) return reply.code(403).send({ error: 'Admin only' });

    const { id } = req.params as { id: string };
    const existing = db
      .prepare('SELECT * FROM drone_captures WHERE id = ?')
      .get(id) as unknown as DroneCaptureRow | undefined;

    if (!existing) {
      return reply.code(404).send({ error: 'Drone capture not found' });
    }

    const body = (req.body ?? {}) as {
      date?: string;
      label?: string;
      align?: {
        x?: number;
        z?: number;
        widthM?: number;
        heightM?: number;
        rotationDeg?: number;
      };
    };

    let nextDate = existing.captured_date;
    if (body.date !== undefined) {
      const trimmed = String(body.date).trim();
      if (!isValidIsoDate(trimmed)) {
        return reply.code(400).send({ error: 'Valid capture date (YYYY-MM-DD) is required' });
      }
      nextDate = trimmed;
    }

    let nextLabel = existing.label;
    if (body.label !== undefined) {
      const trimmed = String(body.label).trim();
      if (!trimmed || trimmed.length > 120) {
        return reply.code(400).send({ error: 'Label is required (max 120 characters)' });
      }
      nextLabel = trimmed;
    }

    const align = body.align ?? {};
    const nextX = parseFiniteNumber(align.x, existing.align_x, -500, 500);
    const nextZ = parseFiniteNumber(align.z, existing.align_z, -500, 500);
    const nextWidthM = parseFiniteNumber(align.widthM, existing.align_width_m, 10, 1000);
    const nextHeightM = parseFiniteNumber(align.heightM, existing.align_height_m, 10, 1000);
    const nextRot = parseFiniteNumber(align.rotationDeg, existing.align_rotation_deg, -360, 360);

    if (
      nextX === null ||
      nextZ === null ||
      nextWidthM === null ||
      nextHeightM === null ||
      nextRot === null
    ) {
      return reply.code(400).send({ error: 'Invalid alignment values' });
    }

    db.prepare(`
      UPDATE drone_captures
      SET captured_date = ?,
          label = ?,
          align_x = ?,
          align_z = ?,
          align_width_m = ?,
          align_height_m = ?,
          align_rotation_deg = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(nextDate, nextLabel, nextX, nextZ, nextWidthM, nextHeightM, nextRot, id);

    const updated = db
      .prepare('SELECT * FROM drone_captures WHERE id = ?')
      .get(id) as unknown as DroneCaptureRow;
    return { capture: serializeDroneCapture(updated) };
  });

  // Admin-only DELETE for uploaded drone captures
  app.delete('/api/drone/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    if (!req.user.is_admin) return reply.code(403).send({ error: 'Admin only' });

    const { id } = req.params as { id: string };
    const existing = db
      .prepare('SELECT * FROM drone_captures WHERE id = ?')
      .get(id) as unknown as DroneCaptureRow | undefined;

    if (!existing) {
      return reply.code(404).send({ error: 'Drone capture not found' });
    }
    if (existing.is_seeded) {
      return reply.code(400).send({ error: 'Built-in baseline drone captures cannot be deleted' });
    }

    db.prepare('DELETE FROM drone_captures WHERE id = ?').run(id);
    if (existing.filename) {
      safeUnlink(path.join(droneDir, existing.filename));
    }
    return { ok: true, id };
  });
}
