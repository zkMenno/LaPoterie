import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isSuperAdmin } from '../auth.js';
import type { SplatCaptureRow } from '../db.js';

export const MAX_SPLAT_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB

export interface SplatAlign {
  position: [number, number, number];
  rotationDeg: [number, number, number];
  scale: [number, number, number];
}

export interface SerializedSplatCapture {
  id: string;
  date: string;
  label: string;
  format: 'spz' | 'splat';
  url: string;
  fileSizeBytes: number;
  align: SplatAlign;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_SPLAT_ALIGN: SplatAlign = {
  position: [0, 0, 0],
  rotationDeg: [0, 0, 0],
  scale: [1, 1, 1],
};

function clampFinite(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeAlign(raw: unknown, fallback: SplatAlign = DEFAULT_SPLAT_ALIGN): SplatAlign {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Record<string, unknown>;
  const pos = Array.isArray(obj.position) ? obj.position : fallback.position;
  const rot = Array.isArray(obj.rotationDeg) ? obj.rotationDeg : fallback.rotationDeg;
  const scl = Array.isArray(obj.scale) ? obj.scale : fallback.scale;

  return {
    position: [
      clampFinite(pos[0], fallback.position[0], -500, 500),
      clampFinite(pos[1], fallback.position[1], -100, 200),
      clampFinite(pos[2], fallback.position[2], -500, 500),
    ],
    rotationDeg: [
      clampFinite(rot[0], fallback.rotationDeg[0], -360, 360),
      clampFinite(rot[1], fallback.rotationDeg[1], -360, 360),
      clampFinite(rot[2], fallback.rotationDeg[2], -360, 360),
    ],
    scale: [
      clampFinite(scl[0], fallback.scale[0], 0.01, 50),
      clampFinite(scl[1], fallback.scale[1], 0.01, 50),
      clampFinite(scl[2], fallback.scale[2], 0.01, 50),
    ],
  };
}

function parseAlignJson(raw: string): SplatAlign {
  try {
    return sanitizeAlign(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SPLAT_ALIGN };
  }
}

export function serializeSplatCapture(row: SplatCaptureRow): SerializedSplatCapture & {
  title: string;
  filename: string;
  sizeBytes: number;
} {
  const filename = row.filename || path.basename(row.file_path);
  const label = row.label || row.title || 'Site Capture';
  const sizeBytes = row.file_size_bytes || row.size_bytes || 0;
  return {
    id: row.id,
    date: row.captured_date,
    label,
    title: row.title || label,
    filename,
    format: row.file_format as 'spz' | 'splat',
    url: row.url || `/api/splats/files/${encodeURIComponent(filename)}`,
    fileSizeBytes: sizeBytes,
    sizeBytes,
    align: parseAlignJson(row.align_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Validates file signature on disk without loading the file into RAM.
 * - `.spz`: standard Niantic SPZ is gzip-compressed (1F 8B) or raw uncompressed NGSP header (4E 47 53 50).
 * - `.splat`: fixed 32-byte records (pos 3x f32, scale 3x f32, rgba 4x u8, rot 4x u8).
 */
function validateSplatFile(filePath: string, format: 'spz' | 'splat'): { ok: true; size: number } | { ok: false; error: string } {
  const stat = fs.statSync(filePath);
  if (stat.size <= 0) {
    return { ok: false, error: 'Uploaded file is empty' };
  }

  if (format === 'spz') {
    if (stat.size < 16) {
      return { ok: false, error: 'Invalid .spz file (too small)' };
    }
    const fd = fs.openSync(filePath, 'r');
    try {
      const hdr = Buffer.alloc(4);
      const read = fs.readSync(fd, hdr, 0, 4, 0);
      const isGzip = read >= 2 && hdr[0] === 0x1f && hdr[1] === 0x8b;
      const isRawSpz = read >= 4 && hdr[0] === 0x4e && hdr[1] === 0x47 && hdr[2] === 0x53 && hdr[3] === 0x50;
      if (!isGzip && !isRawSpz) {
        return { ok: false, error: 'Invalid .spz file signature (expected gzip-compressed SPZ)' };
      }
      return { ok: true, size: stat.size };
    } finally {
      fs.closeSync(fd);
    }
  }

  // .splat: 32 bytes per splat record
  if (stat.size < 32 || stat.size % 32 !== 0) {
    return { ok: false, error: 'Invalid .splat file (size must be a positive multiple of 32 bytes)' };
  }
  return { ok: true, size: stat.size };
}

function requireSuperAdmin(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!req.user) {
    reply.code(401).send({ error: 'Sign in required' });
    return false;
  }
  if (!isSuperAdmin(req.user)) {
    reply.code(403).send({ error: 'Super admin only' });
    return false;
  }
  return true;
}

export function registerSplatRoutes(app: FastifyInstance, db: DatabaseSync, dataDir: string): void {
  const tmpDir = path.join(dataDir, 'uploads', '.tmp');
  const splatsDir = path.join(dataDir, 'uploads', 'splats');

  const ensureDirs = () => {
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.mkdirSync(splatsDir, { recursive: true });
  };

  // List all Gaussian Splat captures (public read-only so viewers & family can see build progress)
  app.get('/api/splats', async () => {
    const rows = db
      .prepare('SELECT * FROM splat_captures ORDER BY captured_date DESC, created_at DESC')
      .all() as unknown as SplatCaptureRow[];
    return { splats: rows.map(serializeSplatCapture) };
  });

  // Streaming upload up to 200 MB directly to /data/uploads/.tmp/ -> /data/uploads/splats/
  // (NEVER buffered in Node RAM or /tmp tmpfs; excluded from the daily offsite backups)
  app.post('/api/splats/upload', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    if (!req.isMultipart()) {
      return reply.code(400).send({ error: 'Expected multipart/form-data upload' });
    }

    ensureDirs();

    let label = '';
    let capturedDate = '';
    let format: 'spz' | 'splat' | null = null;
    let tmpPath: string | null = null;
    let truncated = false;
    let fileReceived = false;

    try {
      const parts = req.parts({
        limits: {
          fileSize: MAX_SPLAT_UPLOAD_BYTES,
          files: 1,
          fields: 20,
        },
      });

      for await (const part of parts) {
        if (part.type === 'field') {
          const val = typeof part.value === 'string' ? part.value.trim() : '';
          if (part.fieldname === 'label') label = val;
          else if (part.fieldname === 'date') capturedDate = val;
        } else if (part.type === 'file') {
          const origName = (part.filename || '').toLowerCase();
          const ext = path.extname(origName);
          if (ext !== '.spz' && ext !== '.splat') {
            // Drain stream so connection closes cleanly before rejecting
            part.file.resume();
            return reply.code(400).send({ error: 'Only .spz and .splat Gaussian Splat files are supported' });
          }
          format = ext === '.spz' ? 'spz' : 'splat';
          fileReceived = true;

          const tmpName = `splat-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
          tmpPath = path.join(tmpDir, tmpName);
          await pipeline(part.file, fs.createWriteStream(tmpPath));
          if (part.file.truncated) {
            truncated = true;
          }
        }
      }

      if (!fileReceived || !tmpPath || !format) {
        return reply.code(400).send({ error: 'No .spz or .splat file provided' });
      }

      if (truncated) {
        return reply.code(413).send({ error: 'File exceeds the 200 MB upload limit' });
      }

      const check = validateSplatFile(tmpPath, format);
      if (!check.ok) {
        return reply.code(400).send({ error: check.error });
      }

      const cleanDate = capturedDate && isValidIsoDate(capturedDate) ? capturedDate : todayIso();
      const cleanLabel = (label || `Splat ${cleanDate}`).slice(0, 80);
      const id = `splat-${cleanDate}-${crypto.randomBytes(4).toString('hex')}`;
      const filename = `${id}.${format}`;
      const finalPath = path.join(splatsDir, filename);

      fs.renameSync(tmpPath, finalPath);
      tmpPath = null; // Moved successfully; do not unlink in finally

      const alignJson = JSON.stringify(DEFAULT_SPLAT_ALIGN);
      db.prepare(`
        INSERT INTO splat_captures (
          id, captured_date, label, file_path, file_format, align_json, file_size_bytes, uploaded_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, cleanDate, cleanLabel, filename, format, alignJson, check.size, req.user!.id);

      const created = db
        .prepare('SELECT * FROM splat_captures WHERE id = ?')
        .get(id) as unknown as SplatCaptureRow;

      return reply.code(201).send({ splat: serializeSplatCapture(created) });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({ error: 'File exceeds the 200 MB upload limit' });
      }
      throw err;
    } finally {
      if (tmpPath && fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup errors
        }
      }
    }
  });

  // Save 3D Alignment Gizmo transform (position, rotationDeg, scale) and/or metadata
  app.patch('/api/splats/:id', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare('SELECT * FROM splat_captures WHERE id = ?')
      .get(id) as unknown as SplatCaptureRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Splat capture not found' });
    }

    const body = (req.body ?? {}) as {
      label?: string;
      date?: string;
      align?: Partial<SplatAlign>;
    };

    const nextLabel =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 80)
        : existing.label;
    const nextDate =
      typeof body.date === 'string' && isValidIsoDate(body.date.trim())
        ? body.date.trim()
        : existing.captured_date;
    const currentAlign = parseAlignJson(existing.align_json);
    const nextAlign = body.align ? sanitizeAlign(body.align, currentAlign) : currentAlign;

    db.prepare(`
      UPDATE splat_captures
      SET label = ?, captured_date = ?, align_json = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextLabel, nextDate, JSON.stringify(nextAlign), id);

    const updated = db
      .prepare('SELECT * FROM splat_captures WHERE id = ?')
      .get(id) as unknown as SplatCaptureRow;

    return { splat: serializeSplatCapture(updated) };
  });

  // Delete a Gaussian Splat capture and remove its file from /data/uploads/splats/
  app.delete('/api/splats/:id', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare('SELECT * FROM splat_captures WHERE id = ?')
      .get(id) as unknown as SplatCaptureRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Splat capture not found' });
    }

    db.prepare('DELETE FROM splat_captures WHERE id = ?').run(id);
    const fullPath = path.join(splatsDir, path.basename(existing.file_path));
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // ignore missing file
      }
    }

    return { ok: true, id };
  });

  // Stream stored .spz/.splat/.ply file back to Spark.js (public read-only)
  app.get('/api/splats/files/:filename', async (req, reply) => {
    const { filename } = req.params as { filename: string };
    if (
      !filename ||
      filename.includes('..') ||
      !/^[a-zA-Z0-9._-]+$/.test(filename) ||
      !/\.(spz|splat|ply)$/i.test(filename)
    ) {
      return reply.code(400).send({ error: 'Invalid splat filename' });
    }
    const baseDir = path.resolve(splatsDir);
    const fullPath = path.resolve(baseDir, filename);
    if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) {
      return reply.code(404).send({ error: 'Splat file not found' });
    }

    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) {
      return reply.code(404).send({ error: 'Splat file not found' });
    }
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Length', String(stat.size));
    reply.header('Cache-Control', 'private, max-age=3600');
    return reply.send(fs.createReadStream(fullPath));
  });
}
