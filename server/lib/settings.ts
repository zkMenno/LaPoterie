import type { DatabaseSync } from 'node:sqlite';

export const DEFAULT_OPENROUTER_MODEL = 'anthropic/claude-haiku-5.5';
/** Second, independent model from another vendor; a field is accepted only when both agree. */
export const DEFAULT_OPENROUTER_CHECK_MODEL = 'openai/gpt-6.1-sol';
export const DEFAULT_AI_3D_DAILY_CAP = 15;

export const SETTING_KEYS = {
  openRouterApiKey: 'openrouter_api_key',
  openRouterModel: 'openrouter_model',
  tripoApiKey: 'tripo_api_key',
  meshyApiKey: 'meshy_api_key',
  brightDataApiKey: 'brightdata_api_key',
  brightDataZone: 'brightdata_zone',
  ai3dDailyCap: 'ai_3d_daily_cap',
} as const;

export type SettingSource = 'admin' | 'env' | 'none';
export type ValueSettingSource = 'admin' | 'env' | 'default';

export interface EffectiveAiSettings {
  openRouterApiKey: string;
  openRouterModel: string;
  tripoApiKey: string;
  meshyApiKey: string;
  ai3dDailyCap: number;
  /** Bright Data Web Unlocker: backup fetch for shops that block our server. Both must be set. */
  brightDataApiKey: string;
  brightDataZone: string;
}

export interface SecretStatusView {
  configured: boolean;
  source: SettingSource;
  masked: string;
}

export interface AdminSettingsView {
  openRouterApiKey: SecretStatusView;
  openRouterModel: { value: string; source: ValueSettingSource };
  tripoApiKey: SecretStatusView;
  meshyApiKey: SecretStatusView;
  brightDataApiKey: SecretStatusView;
  brightDataZone: { value: string; source: ValueSettingSource };
  ai3dDailyCap: { value: number; source: ValueSettingSource };
  activeAi3dProvider: 'tripo' | 'meshy' | null;
}

export interface AdminSettingsPatch {
  openRouterApiKey?: string | null;
  openRouterModel?: string | null;
  tripoApiKey?: string | null;
  meshyApiKey?: string | null;
  brightDataApiKey?: string | null;
  brightDataZone?: string | null;
  ai3dDailyCap?: number | string | null;
}

function readDbSettings(db?: DatabaseSync): Map<string, string> {
  const map = new Map<string, string>();
  if (!db) return map;
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  for (const row of rows) {
    if (typeof row.value === 'string' && row.value.trim()) {
      map.set(row.key, row.value.trim());
    }
  }
  return map;
}

function parseDailyCap(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1 && n <= 500) return n;
  return null;
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function getEffectiveAiSettings(db?: DatabaseSync): EffectiveAiSettings {
  const stored = readDbSettings(db);

  const openRouterApiKey =
    stored.get(SETTING_KEYS.openRouterApiKey) || process.env.OPENROUTER_API_KEY?.trim() || '';
  const openRouterModel =
    stored.get(SETTING_KEYS.openRouterModel) ||
    process.env.OPENROUTER_MODEL?.trim() ||
    DEFAULT_OPENROUTER_MODEL;
  const tripoApiKey =
    stored.get(SETTING_KEYS.tripoApiKey) || process.env.TRIPO_API_KEY?.trim() || '';
  const meshyApiKey =
    stored.get(SETTING_KEYS.meshyApiKey) || process.env.MESHY_API_KEY?.trim() || '';

  const ai3dDailyCap =
    parseDailyCap(stored.get(SETTING_KEYS.ai3dDailyCap)) ??
    parseDailyCap(process.env.AI_3D_DAILY_CAP) ??
    DEFAULT_AI_3D_DAILY_CAP;

  const brightDataApiKey =
    stored.get(SETTING_KEYS.brightDataApiKey) || process.env.BRIGHTDATA_API_KEY?.trim() || '';
  const brightDataZone =
    stored.get(SETTING_KEYS.brightDataZone) || process.env.BRIGHTDATA_ZONE?.trim() || '';

  return {
    openRouterApiKey,
    openRouterModel,
    tripoApiKey,
    meshyApiKey,
    ai3dDailyCap,
    brightDataApiKey,
    brightDataZone,
  };
}

function secretView(dbVal: string | undefined, envVal: string | undefined): SecretStatusView {
  const adminKey = dbVal?.trim() || '';
  if (adminKey) {
    return { configured: true, source: 'admin', masked: maskSecret(adminKey) };
  }
  const envKey = envVal?.trim() || '';
  if (envKey) {
    return { configured: true, source: 'env', masked: maskSecret(envKey) };
  }
  return { configured: false, source: 'none', masked: '' };
}

export function getAdminSettingsView(db: DatabaseSync): AdminSettingsView {
  const stored = readDbSettings(db);

  const openRouterApiKey = secretView(
    stored.get(SETTING_KEYS.openRouterApiKey),
    process.env.OPENROUTER_API_KEY
  );
  const tripoApiKey = secretView(
    stored.get(SETTING_KEYS.tripoApiKey),
    process.env.TRIPO_API_KEY
  );
  const meshyApiKey = secretView(
    stored.get(SETTING_KEYS.meshyApiKey),
    process.env.MESHY_API_KEY
  );

  const brightDataApiKey = secretView(
    stored.get(SETTING_KEYS.brightDataApiKey),
    process.env.BRIGHTDATA_API_KEY
  );
  const dbZone = stored.get(SETTING_KEYS.brightDataZone);
  const envZone = process.env.BRIGHTDATA_ZONE?.trim();
  const brightDataZone: { value: string; source: ValueSettingSource } = dbZone
    ? { value: dbZone, source: 'admin' }
    : envZone
      ? { value: envZone, source: 'env' }
      : { value: '', source: 'default' };

  const dbModel = stored.get(SETTING_KEYS.openRouterModel);
  const envModel = process.env.OPENROUTER_MODEL?.trim();
  const openRouterModel: { value: string; source: ValueSettingSource } = dbModel
    ? { value: dbModel, source: 'admin' }
    : envModel
      ? { value: envModel, source: 'env' }
      : { value: DEFAULT_OPENROUTER_MODEL, source: 'default' };

  const dbCap = parseDailyCap(stored.get(SETTING_KEYS.ai3dDailyCap));
  const envCap = parseDailyCap(process.env.AI_3D_DAILY_CAP);
  const ai3dDailyCap: { value: number; source: ValueSettingSource } =
    dbCap !== null
      ? { value: dbCap, source: 'admin' }
      : envCap !== null
        ? { value: envCap, source: 'env' }
        : { value: DEFAULT_AI_3D_DAILY_CAP, source: 'default' };

  const activeAi3dProvider: 'tripo' | 'meshy' | null = tripoApiKey.configured
    ? 'tripo'
    : meshyApiKey.configured
      ? 'meshy'
      : null;

  return {
    openRouterApiKey,
    openRouterModel,
    tripoApiKey,
    meshyApiKey,
    brightDataApiKey,
    brightDataZone,
    ai3dDailyCap,
    activeAi3dProvider,
  };
}

export function updateAdminSettings(
  db: DatabaseSync,
  userId: number,
  patch: AdminSettingsPatch
): { ok: true; settings: AdminSettingsView } | { ok: false; error: string } {
  const upsert = db.prepare(`
    INSERT INTO app_settings (key, value, updated_at, updated_by)
    VALUES (?, ?, datetime('now'), ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = datetime('now'),
      updated_by = excluded.updated_by
  `);
  const remove = db.prepare('DELETE FROM app_settings WHERE key = ?');

  const secretFields: Array<[keyof Pick<AdminSettingsPatch, 'openRouterApiKey' | 'tripoApiKey' | 'meshyApiKey' | 'brightDataApiKey'>, string, string]> = [
    ['openRouterApiKey', SETTING_KEYS.openRouterApiKey, 'OpenRouter API key'],
    ['tripoApiKey', SETTING_KEYS.tripoApiKey, 'Tripo3D API key'],
    ['meshyApiKey', SETTING_KEYS.meshyApiKey, 'Meshy API key'],
    ['brightDataApiKey', SETTING_KEYS.brightDataApiKey, 'Bright Data API key'],
  ];

  // Validate everything before writing
  for (const [prop, , label] of secretFields) {
    const val = patch[prop];
    if (val === undefined || val === null) continue;
    if (typeof val !== 'string') {
      return { ok: false, error: `${label} must be a string` };
    }
    const trimmed = val.trim();
    if (trimmed.length > 512) {
      return { ok: false, error: `${label} is too long (max 512 chars)` };
    }
    if (/[\r\n]/.test(trimmed)) {
      return { ok: false, error: `${label} must not contain line breaks` };
    }
  }

  if (patch.openRouterModel !== undefined && patch.openRouterModel !== null) {
    if (typeof patch.openRouterModel !== 'string') {
      return { ok: false, error: 'OpenRouter model must be a string' };
    }
    const model = patch.openRouterModel.trim();
    if (model.length > 120) {
      return { ok: false, error: 'OpenRouter model name is too long (max 120 chars)' };
    }
    if (model && !/^[a-zA-Z0-9._:/~-]+$/.test(model)) {
      return { ok: false, error: 'OpenRouter model contains invalid characters' };
    }
  }

  if (patch.brightDataZone !== undefined && patch.brightDataZone !== null) {
    if (typeof patch.brightDataZone !== 'string') {
      return { ok: false, error: 'Bright Data zone must be a string' };
    }
    const zone = patch.brightDataZone.trim();
    if (zone.length > 80 || (zone && !/^[a-zA-Z0-9_-]+$/.test(zone))) {
      return { ok: false, error: 'Bright Data zone name: letters, digits, _ and - only (max 80)' };
    }
  }

  if (patch.ai3dDailyCap !== undefined && patch.ai3dDailyCap !== null && patch.ai3dDailyCap !== '') {
    const cap = parseDailyCap(patch.ai3dDailyCap);
    if (cap === null) {
      return { ok: false, error: 'Daily AI 3D cap must be a whole number between 1 and 500' };
    }
  }

  // Apply validated changes
  for (const [prop, dbKey] of secretFields) {
    const val = patch[prop];
    if (val === undefined) continue;
    if (val === null || val.trim() === '') {
      remove.run(dbKey);
    } else {
      upsert.run(dbKey, val.trim(), userId);
    }
  }

  if (patch.openRouterModel !== undefined) {
    const model = patch.openRouterModel === null ? '' : patch.openRouterModel.trim();
    if (!model) {
      remove.run(SETTING_KEYS.openRouterModel);
    } else {
      upsert.run(SETTING_KEYS.openRouterModel, model, userId);
    }
  }

  if (patch.brightDataZone !== undefined) {
    const zone = patch.brightDataZone === null ? '' : patch.brightDataZone.trim();
    if (!zone) remove.run(SETTING_KEYS.brightDataZone);
    else upsert.run(SETTING_KEYS.brightDataZone, zone, userId);
  }

  if (patch.ai3dDailyCap !== undefined) {
    if (patch.ai3dDailyCap === null || patch.ai3dDailyCap === '') {
      remove.run(SETTING_KEYS.ai3dDailyCap);
    } else {
      const cap = parseDailyCap(patch.ai3dDailyCap)!;
      upsert.run(SETTING_KEYS.ai3dDailyCap, String(cap), userId);
    }
  }

  return { ok: true, settings: getAdminSettingsView(db) };
}

export interface OpenRouterModelOption {
  id: string;
  name: string;
  promptPerM: number | null;
  completionPerM: number | null;
  contextLength: number | null;
}

export interface OpenRouterModelsResult {
  models: OpenRouterModelOption[];
  cached: boolean;
  fetchedAt: string | null;
  degraded: boolean;
}

const OPENROUTER_MODELS_TTL_MS = 30 * 60 * 1000;
let cachedModels: { models: OpenRouterModelOption[]; fetchedAtMs: number } | null = null;

function parseUsdPerMillion(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1_000_000 * 10_000) / 10_000;
}

/**
 * Fetches OpenRouter's public chat/text model catalog with a 30-minute in-memory cache.
 * Falls back to stale cache or an empty degraded list if OpenRouter is unreachable.
 */
export async function fetchOpenRouterModels(opts?: {
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<OpenRouterModelsResult> {
  const now = Date.now();
  if (!opts?.forceRefresh && cachedModels && now - cachedModels.fetchedAtMs < OPENROUTER_MODELS_TTL_MS) {
    return {
      models: cachedModels.models,
      cached: true,
      fetchedAt: new Date(cachedModels.fetchedAtMs).toISOString(),
      degraded: false,
    };
  }

  const doFetch = opts?.fetchImpl ?? fetch;
  const timeoutMs = process.env.NODE_ENV === 'test' && !opts?.fetchImpl ? 500 : 8_000;
  try {
    const res = await doFetch('https://openrouter.ai/api/v1/models', {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as {
      data?: Array<{
        id?: unknown;
        name?: unknown;
        context_length?: unknown;
        pricing?: { prompt?: unknown; completion?: unknown };
      }>;
    };
    const rawList = Array.isArray(body?.data) ? body.data : [];
    const seen = new Set<string>();
    const models: OpenRouterModelOption[] = [];
    for (const item of rawList) {
      if (typeof item?.id !== 'string') continue;
      const id = item.id.trim();
      if (!id || id.length > 120 || seen.has(id) || !/^[a-zA-Z0-9._:/~-]+$/.test(id)) continue;
      seen.add(id);
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id;
      const ctx = typeof item.context_length === 'number' && item.context_length > 0 ? item.context_length : null;
      models.push({
        id,
        name,
        promptPerM: parseUsdPerMillion(item.pricing?.prompt),
        completionPerM: parseUsdPerMillion(item.pricing?.completion),
        contextLength: ctx,
      });
    }
    if (models.length > 0) {
      cachedModels = { models, fetchedAtMs: now };
    }
    return {
      models,
      cached: false,
      fetchedAt: new Date(now).toISOString(),
      degraded: models.length === 0,
    };
  } catch {
    if (cachedModels) {
      return {
        models: cachedModels.models,
        cached: true,
        fetchedAt: new Date(cachedModels.fetchedAtMs).toISOString(),
        degraded: true,
      };
    }
    return { models: [], cached: false, fetchedAt: null, degraded: true };
  }
}
