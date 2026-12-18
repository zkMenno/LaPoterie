import type { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { Ai3dJobRow } from '../db.js';
import { safeFetch } from './ssrf-fetch.js';
import { sanitizeAndOptimizeGlb } from './glb-pipeline.js';
import type { UploadPaths } from './storage.js';
import { DEFAULT_AI_3D_DAILY_CAP, getEffectiveAiSettings } from './settings.js';

/** What one image-to-3D job costs (Tripo/Meshy, rounded up; Menno 16/12). Shown to the person before every paid job. */
export const AI3D_COST_EUR = 0.5;

export { DEFAULT_AI_3D_DAILY_CAP };

export interface Ai3dQuota {
  dailyCap: number;
  usedToday: number;
  remainingToday: number;
  provider: 'tripo' | 'meshy' | 'mock' | null;
}

export interface Ai3dProviderAdapter {
  name: 'tripo' | 'meshy' | 'mock';
  startJob: (imageBuffer: Buffer, mimeType: string) => Promise<{
    providerTaskId: string;
    immediateGlbBytes?: Uint8Array;
  }>;
  pollJob: (providerTaskId: string) => Promise<
    | { status: 'processing' }
    | { status: 'failed'; error: string }
    | { status: 'succeeded'; glbUrl?: string; glbBytes?: Uint8Array }
  >;
}

export function getAi3dDailyCap(db?: DatabaseSync): number {
  return getEffectiveAiSettings(db).ai3dDailyCap;
}

export function getAi3dQuota(db: DatabaseSync, overrideProvider?: Ai3dProviderAdapter | null): Ai3dQuota {
  const settings = getEffectiveAiSettings(db);
  const dailyCap = settings.ai3dDailyCap;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM ai_3d_jobs
       WHERE counted_toward_quota = 1 AND date(created_at) = date('now')`
    )
    .get() as { c: number };
  const usedToday = Number(row?.c ?? 0);
  const provider =
    overrideProvider?.name ??
    (settings.tripoApiKey
      ? 'tripo'
      : settings.meshyApiKey
        ? 'meshy'
        : null);

  return {
    dailyCap,
    usedToday,
    remainingToday: Math.max(0, dailyCap - usedToday),
    provider,
  };
}

export function createConfiguredAi3dProvider(db?: DatabaseSync): Ai3dProviderAdapter | null {
  const settings = getEffectiveAiSettings(db);
  if (settings.tripoApiKey) {
    return createTripoAdapter(settings.tripoApiKey);
  }
  if (settings.meshyApiKey) {
    return createMeshyAdapter(settings.meshyApiKey);
  }
  return null;
}

function createTripoAdapter(apiKey: string): Ai3dProviderAdapter {
  const baseUrl = 'https://api.tripo3d.ai/v2/openapi';
  return {
    name: 'tripo',
    async startJob(imageBuffer: Buffer, mimeType: string) {
      // 1. Upload image to Tripo to get an image_token
      const form = new FormData();
      const ext = mimeType.includes('png') ? 'png' : 'jpg';
      form.append('file', new Blob([new Uint8Array(imageBuffer)], { type: mimeType }), `product.${ext}`);

      const uploadRes = await fetch(`${baseUrl}/upload`, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });
      if (!uploadRes.ok) {
        throw new Error(`Tripo3D upload failed (${uploadRes.status})`);
      }
      const uploadJson = (await uploadRes.json()) as { data?: { image_token?: string } };
      const imageToken = uploadJson.data?.image_token;
      if (!imageToken) throw new Error('Tripo3D did not return an image_token');

      // 2. Start image_to_model task
      const taskRes = await fetch(`${baseUrl}/task`, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'image_to_model',
          file: { type: ext, file_token: imageToken },
        }),
      });
      if (!taskRes.ok) {
        throw new Error(`Tripo3D task creation failed (${taskRes.status})`);
      }
      const taskJson = (await taskRes.json()) as { data?: { task_id?: string } };
      const taskId = taskJson.data?.task_id;
      if (!taskId) throw new Error('Tripo3D did not return a task_id');
      return { providerTaskId: taskId };
    },

    async pollJob(providerTaskId: string) {
      const res = await fetch(`${baseUrl}/task/${encodeURIComponent(providerTaskId)}`, {
        signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        return { status: 'failed', error: `Tripo3D poll failed (${res.status})` };
      }
      const json = (await res.json()) as {
        data?: {
          status?: string;
          output?: { model?: string; pbr_model?: string };
        };
      };
      const st = json.data?.status;
      if (st === 'success') {
        const glbUrl = json.data?.output?.pbr_model || json.data?.output?.model;
        if (!glbUrl) return { status: 'failed', error: 'Tripo3D succeeded without a model URL' };
        return { status: 'succeeded', glbUrl };
      }
      if (st === 'failed' || st === 'cancelled' || st === 'unknown') {
        return { status: 'failed', error: `Tripo3D job ${st}` };
      }
      return { status: 'processing' };
    },
  };
}

function createMeshyAdapter(apiKey: string): Ai3dProviderAdapter {
  const baseUrl = 'https://api.meshy.ai/openapi/v1/image-to-3d';
  return {
    name: 'meshy',
    async startJob(imageBuffer: Buffer, mimeType: string) {
      const dataUri = `data:${mimeType};base64,${imageBuffer.toString('base64')}`;
      const res = await fetch(baseUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          image_url: dataUri,
          enable_pbr: true,
          should_remesh: true,
          topology: 'triangle',
          target_polycount: 30000,
        }),
      });
      if (!res.ok) {
        throw new Error(`Meshy task creation failed (${res.status})`);
      }
      const json = (await res.json()) as { result?: string };
      if (!json.result) throw new Error('Meshy did not return a task id');
      return { providerTaskId: json.result };
    },

    async pollJob(providerTaskId: string) {
      const res = await fetch(`${baseUrl}/${encodeURIComponent(providerTaskId)}`, {
        signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        return { status: 'failed', error: `Meshy poll failed (${res.status})` };
      }
      const json = (await res.json()) as {
        status?: string;
        model_urls?: { glb?: string };
        task_error?: { message?: string };
      };
      if (json.status === 'SUCCEEDED') {
        const glbUrl = json.model_urls?.glb;
        if (!glbUrl) return { status: 'failed', error: 'Meshy succeeded without a .glb URL' };
        return { status: 'succeeded', glbUrl };
      }
      if (json.status === 'FAILED' || json.status === 'EXPIRED') {
        return { status: 'failed', error: json.task_error?.message || `Meshy job ${json.status}` };
      }
      return { status: 'processing' };
    },
  };
}

/**
 * Resolves a local image URL (/uploads/small/thumbs/...) or data URL to raw image bytes.
 */
export function resolveImageInputToBuffer(
  imageUrl: string,
  uploadPaths: UploadPaths
): { buffer: Buffer; mimeType: string } | null {
  const s = imageUrl.trim();
  if (!s) return null;

  const dataMatch = s.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (dataMatch) {
    return {
      mimeType: dataMatch[1],
      buffer: Buffer.from(dataMatch[2], 'base64'),
    };
  }

  if (s.startsWith('/uploads/small/thumbs/')) {
    const fileName = path.basename(s);
    if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) return null;
    const fullPath = path.join(uploadPaths.thumbsDir, fileName);
    if (!fs.existsSync(fullPath)) return null;
    const ext = path.extname(fileName).toLowerCase();
    const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return { buffer: fs.readFileSync(fullPath), mimeType };
  }

  return null;
}

/**
 * Downloads (via SSRF-safe fetch if URL) and runs the mandatory gltf-transform
 * sanitizer on a completed AI 3D model, persisting it and updating the job row.
 */
export async function finalizeAi3dJob(
  db: DatabaseSync,
  job: Ai3dJobRow,
  uploadPaths: UploadPaths,
  result: { glbUrl?: string; glbBytes?: Uint8Array }
): Promise<Ai3dJobRow> {
  try {
    let rawBytes: Uint8Array;
    if (result.glbBytes) {
      rawBytes = result.glbBytes;
    } else if (result.glbUrl) {
      const fetched = await safeFetch(result.glbUrl, {
        timeoutMs: 25_000,
        maxBytes: 25 * 1024 * 1024,
      });
      if (fetched.status !== 200) {
        throw new Error(`Failed to download AI 3D model (HTTP ${fetched.status})`);
      }
      rawBytes = fetched.body;
    } else {
      throw new Error('No .glb data returned by AI 3D provider');
    }

    const sanitized = await sanitizeAndOptimizeGlb(rawBytes, uploadPaths.modelsDir);

    db.prepare(`
      UPDATE ai_3d_jobs
      SET status = 'succeeded', model_url = ?, error = '', updated_at = datetime('now')
      WHERE id = ?
    `).run(sanitized.modelUrl, job.id);

    if (job.cache_key) {
      db.prepare(`
        INSERT INTO import_cache (cache_key, kind, payload_json, model_url, image_url)
        VALUES (?, 'ai3d', ?, ?, '')
        ON CONFLICT(cache_key) DO UPDATE SET model_url = excluded.model_url, payload_json = excluded.payload_json
      `).run(
        job.cache_key,
        JSON.stringify({
          triangleCount: sanitized.triangleCount,
          sizeBytes: sanitized.sizeBytes,
          boundsM: sanitized.boundsM,
        }),
        sanitized.modelUrl
      );
    }

    return db.prepare('SELECT * FROM ai_3d_jobs WHERE id = ?').get(job.id) as unknown as Ai3dJobRow;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to sanitize AI 3D model';
    db.prepare(`
      UPDATE ai_3d_jobs
      SET status = 'failed', error = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(msg.slice(0, 400), job.id);
    return db.prepare('SELECT * FROM ai_3d_jobs WHERE id = ?').get(job.id) as unknown as Ai3dJobRow;
  }
}
