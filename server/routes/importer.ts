import { canEditHome } from '../auth.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { Ai3dJobRow, CatalogItemRow, ImportCacheRow, PlacedItemRow } from '../db.js';
import { mapCatalog, mapPlaced } from './items.js';
import { safeFetch, SsrfError, type SafeFetchOptions } from '../lib/ssrf-fetch.js';
import {
  GlbValidationError,
  MAX_INPUT_GLB_BYTES,
  sanitizeAndOptimizeGlb,
  saveLocalThumbnail,
} from '../lib/glb-pipeline.js';
import {
  buildDraftFromMeta,
  detectPlanarItem,
  extractIkeaArticleNumber,
  extractIkeaLocale,
  extractMetadataFromHtml,
  extractTextFromPdfBuffer,
  formatIkeaArticleNumber,
  inferMountAndShape,
  inferStoreFromUrl,
  isIkeaUrl,
  nameFromIkeaSlug,
  parseDimensionsAndPriceFromText,
  parseLabelledDimensionsAndPrice,
  parseIkeaKitchenList,
  tryFetchIkeaOfficialGlb,
  type BulkParsedItem,
  type ImportDraft,
} from '../lib/importers.js';
import {
  autoAssembleIkeaKitchen,
  KITCHEN_ZONES,
  parseIkeaPlannerJson,
  type PlannedKitchenUnit,
} from '../lib/ikeaKitchenLayout.js';
import {
  AI3D_COST_EUR,
  createConfiguredAi3dProvider,
  finalizeAi3dJob,
  getAi3dQuota,
  resolveImageInputToBuffer,
  type Ai3dProviderAdapter,
} from '../lib/ai3d.js';
import { safeUnlink, type UploadPaths } from '../lib/storage.js';
import { fetchViaUnblocker, unblockerConfigured, type UnblockerFetch } from '../lib/unblocker.js';
import {
  DEFAULT_OPENROUTER_CHECK_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  getEffectiveAiSettings,
} from '../lib/settings.js';
import {
  crossCheck,
  extractWithModel,
  pageTextForExtraction,
  pickModelPair,
  type DimField,
  type FetchLike,
  type ImportChecks,
  type ModelExtraction,
} from '../lib/productExtract.js';

export interface ImporterRouteOptions {
  uploadPaths: UploadPaths;
  broadcast: (event: string, data: unknown) => void;
  /** Optional overrides for deterministic unit/integration testing */
  safeFetchOpts?: SafeFetchOptions;
  ai3dAdapter?: Ai3dProviderAdapter | null;
  /** Test hook: replaces the OpenRouter HTTP call. */
  openRouterFetch?: FetchLike;
  /** Test hook: replaces the Bright Data HTTP call. */
  unblockerFetch?: UnblockerFetch;
}

const BOT_BLOCK_RE = /akamai|cloudflare|datadome|access denied|just a moment|attention required|captcha|perimeterx|incapsula/i;

function normalizeCacheKey(productUrl: string, articleNumber?: string): string {
  if (articleNumber) {
    const clean = articleNumber.replace(/\D/g, '');
    if (clean.length === 8) return `ikea:${clean}`;
  }
  const trimmed = productUrl.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    u.hash = '';
    // Strip common tracking params
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'gclid', 'fbclid']) {
      u.searchParams.delete(k);
    }
    return `url:${u.toString().toLowerCase()}`;
  } catch {
    return '';
  }
}

function mapJobDto(row: Ai3dJobRow) {
  return {
    id: row.id,
    homeId: row.home_id,
    provider: row.provider,
    status: row.status,
    modelUrl: row.model_url,
    error: row.error,
    countedTowardQuota: Boolean(row.counted_toward_quota),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function registerImporterRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  opts: ImporterRouteOptions
): void {
  const { uploadPaths, broadcast, safeFetchOpts } = opts;

  /** Bright Data backup fetch, when the admin set a key and zone. Null when not configured. */
  const unblockerFor = () => {
    const cfg = getEffectiveAiSettings(db);
    const creds = { apiKey: cfg.brightDataApiKey, zone: cfg.brightDataZone };
    if (!unblockerConfigured(creds)) return null;
    return async (url: string, maxBytes: number) => {
      const res = await fetchViaUnblocker(url, creds, { maxBytes, fetchImpl: opts.unblockerFetch });
      if (res) app.log.info({ host: new URL(url).hostname }, 'fetched via Bright Data');
      return res;
    };
  };

  /** Runs the two extraction models in parallel. Empty list when no OpenRouter key is set. */
  const runAiPair = async (pageText: string, productUrl: string): Promise<ModelExtraction[]> => {
    const cfg = getEffectiveAiSettings(db);
    if (!cfg.openRouterApiKey || !pageText.trim()) return [];
    const [primary, check] = pickModelPair(cfg.openRouterModel, {
      primary: DEFAULT_OPENROUTER_MODEL,
      check: process.env.OPENROUTER_CHECK_MODEL?.trim() || DEFAULT_OPENROUTER_CHECK_MODEL,
    });
    const fetchImpl = opts.openRouterFetch ?? fetch;
    const results = await Promise.all(
      [primary, check].map((m) => extractWithModel(m, pageText, productUrl, cfg.openRouterApiKey, fetchImpl)),
    );
    for (const r of results) {
      if (!r.ok) app.log.warn({ model: r.model, error: r.error }, 'import extraction model failed');
    }
    return results;
  };

  /** Puts confirmed values into the draft; unconfirmed dimensions get the first candidate as a placeholder. */
  const applyChecks = (draft: ImportDraft, checks: ImportChecks): ImportDraft => {
    const out = { ...draft, checks };
    for (const f of ['widthCm', 'depthCm', 'heightCm'] as DimField[]) {
      const v = checks.fields[f];
      if (v.status === 'confirmed' && v.value !== null) out[f] = Math.max(1, Math.round(v.value));
      else if (v.candidates[0]) out[f] = Math.max(1, Math.round(v.candidates[0]));
    }
    const price = checks.fields.priceEur;
    out.priceEur = price.status === 'confirmed' && price.value !== null ? Math.round(price.value * 100) / 100 : 0;
    return out;
  };

  type OfficialModel = {
    modelUrl: string;
    boundsM?: { width: number; height: number; depth: number };
    name?: string;
    priceEur?: number;
    imageUrl?: string;
  };

  /**
   * Turns a product page (HTML from our fetch, or from the user's own browser via the shop button)
   * into a cross-checked draft. Official 3D model bounds and JSON-LD are trusted as-is; two LLMs from
   * different vendors fill gaps only when both agree and both quote the page. Else: ask the user.
   */
  const draftFromPage = async (p: {
    rawUrl: string;
    pageUrl: string;
    html: string;
    articleNumber?: string;
    officialModel: OfficialModel | null;
    /** Thumbnail already saved locally (e.g. uploaded by the shop button). */
    localImageUrl?: string;
  }): Promise<ImportDraft> => {
    const { rawUrl, html, articleNumber, officialModel } = p;
    const meta = html ? extractMetadataFromHtml(html, p.pageUrl) : { store: inferStoreFromUrl(rawUrl) } as ReturnType<typeof extractMetadataFromHtml>;

    if (officialModel?.name && !meta.name) meta.name = officialModel.name;
    if (officialModel?.priceEur && !meta.priceEur) meta.priceEur = officialModel.priceEur;
    if (articleNumber && !meta.name) {
      meta.name = nameFromIkeaSlug(rawUrl) ?? `IKEA ${formatIkeaArticleNumber(articleNumber)}`;
    }

    // Download a .glb linked in the page if there is no official model yet (best effort).
    let modelUrl = officialModel?.modelUrl ?? '';
    let boundsM = officialModel?.boundsM;
    if (!modelUrl && meta.glbUrl) {
      try {
        const glbRes = await safeFetch(meta.glbUrl, { ...safeFetchOpts, timeoutMs: 10_000, maxBytes: MAX_INPUT_GLB_BYTES });
        if (glbRes.status === 200) {
          const sanitized = await sanitizeAndOptimizeGlb(glbRes.body, uploadPaths.modelsDir);
          modelUrl = sanitized.modelUrl;
          boundsM = sanitized.boundsM;
        }
      } catch {
        // best-effort: keep metadata even if remote .glb fails
      }
    }

    const officialBounds = officialModel?.modelUrl && boundsM
      ? { widthCm: boundsM.width * 100, depthCm: boundsM.depth * 100, heightCm: boundsM.height * 100 }
      : undefined;
    const structured = meta.structured ?? {};
    const dimsMissing = (['widthCm', 'depthCm', 'heightCm'] as DimField[]).some(
      (f) => !(officialBounds?.[f] && officialBounds[f]! > 0) && !(structured[f] && structured[f]! > 0),
    );
    const pageText = html ? pageTextForExtraction(html) : '';
    const aiResults = dimsMissing || !structured.priceEur ? await runAiPair(pageText, rawUrl) : [];
    if (!meta.name) meta.name = aiResults.find((r) => r.ok && r.name)?.name ?? undefined;

    // Local thumbnail (never hotlinked)
    let localImageUrl = p.localImageUrl || officialModel?.imageUrl || '';
    if (!localImageUrl && meta.imageUrl) {
      try {
        const imgRes = await safeFetch(meta.imageUrl, { ...safeFetchOpts, timeoutMs: 8000, maxBytes: 5 * 1024 * 1024 });
        if (imgRes.status === 200) localImageUrl = await saveLocalThumbnail(imgRes.body, uploadPaths.thumbsDir);
      } catch {
        // thumbnail optional
      }
    }

    const source: ImportDraft['source'] = modelUrl ? 'ikea-glb' : articleNumber ? 'ikea-meta' : 'url-meta';
    const baseDraft = buildDraftFromMeta(meta, rawUrl, source, {
      modelUrl,
      localImageUrl,
      articleNumber: articleNumber ? formatIkeaArticleNumber(articleNumber) : undefined,
      boundsM,
      preferBounds: Boolean(officialModel?.modelUrl),
    });
    const checks = crossCheck({
      shape: baseDraft.shape,
      isPlanar: baseDraft.isPlanar,
      modelBoundsCm: officialBounds,
      pageData: structured,
      textHints: meta.textHints ?? {},
      ai: aiResults,
    });
    return applyChecks(baseDraft, checks);
  };

  const getActiveAi3dProvider = (): Ai3dProviderAdapter | null => {
    if (opts.ai3dAdapter !== undefined) return opts.ai3dAdapter;
    return createConfiguredAi3dProvider(db);
  };

  // Status & daily AI 3D quota (logged-in users)
  app.get('/api/import/status', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const quota = getAi3dQuota(db, getActiveAi3dProvider());
    const aiSettings = getEffectiveAiSettings(db);
    return {
      openRouterEnabled: Boolean(aiSettings.openRouterApiKey),
      ...quota,
      ai3dCostEur: AI3D_COST_EUR,
    };
  });

  // Path A: Paste Product URL (IKEA official .glb + JSON-LD/OG + optional OpenRouter)
  app.post('/api/import/url', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as { url?: string; skipCache?: boolean };
    const input = String(body.url ?? '').trim();
    if (!input) {
      return reply.code(400).send({ error: 'Product URL is required' });
    }

    // A bare IKEA article number ("102.638.50", "10263850", "s29277516") works without a page fetch.
    const bareArticle = input.match(/^s?(\d{3})[.\s-]?(\d{3})[.\s-]?(\d{2})$/i);
    const rawUrl = bareArticle
      ? `https://www.ikea.com/fr/fr/search/?q=${bareArticle[1]}${bareArticle[2]}${bareArticle[3]}`
      : input;
    const articleNumber = bareArticle
      ? `${bareArticle[1]}${bareArticle[2]}${bareArticle[3]}`
      : isIkeaUrl(rawUrl)
        ? extractIkeaArticleNumber(rawUrl) ?? undefined
        : undefined;
    const cacheKey = normalizeCacheKey(rawUrl, articleNumber);
    let staleIkeaResponse: Record<string, unknown> | null = null;

    // 1. Check local cache first ($0)
    if (cacheKey && !body.skipCache) {
      const cached = db
        .prepare('SELECT * FROM import_cache WHERE cache_key = ?')
        .get(cacheKey) as unknown as ImportCacheRow | undefined;
      if (cached) {
        try {
          const parsed = JSON.parse(cached.payload_json) as ImportDraft;
          // Entries from before the cross-check have no per-field checks: import them again.
          if (!parsed.checks) throw new Error('stale cache entry');
          const cachedModelUrl = cached.model_url || parsed.modelUrl || '';
          const cachedResponse = {
            blocked: false,
            cached: true,
            draft: {
              ...parsed,
              modelUrl: cachedModelUrl,
              imageUrl: cached.image_url || parsed.imageUrl || '',
              source: 'cache' as const,
            },
          };
          // Older IKEA imports failed to decode Draco models: retry those instead of serving a box.
          // If the retry still finds no model, the cached draft is served (see below).
          if (!(articleNumber && !cachedModelUrl && !parsed.isPlanar)) return cachedResponse;
          staleIkeaResponse = cachedResponse;
        } catch {
          // fall through to live fetch
        }
      }
    }

    // 2. Try IKEA official .glb first if it's an IKEA URL or article number
    let ikeaResult: Awaited<ReturnType<typeof tryFetchIkeaOfficialGlb>> = null;
    if (articleNumber) {
      const ub = unblockerFor();
      ikeaResult = await tryFetchIkeaOfficialGlb(
        articleNumber,
        uploadPaths,
        safeFetchOpts,
        extractIkeaLocale(rawUrl),
        ub ? async (url, maxBytes) => (await ub(url, maxBytes))?.body ?? null : undefined,
      );
    }
    if (!ikeaResult && staleIkeaResponse) return staleIkeaResponse;

    // A bare article number has no product page to scrape.
    if (bareArticle) {
      if (!ikeaResult) {
        return {
          blocked: true,
          fallback: 'quick-paste',
          message: `We could not get IKEA's 3D model for ${formatIkeaArticleNumber(articleNumber!)}. Open the product page and click the "➕ La Poterie" button in your bookmarks bar.`,
          draft: { productUrl: rawUrl, store: 'IKEA', articleNumber: formatIkeaArticleNumber(articleNumber!) },
        };
      }
      const draft = buildDraftFromMeta(
        { name: `IKEA ${formatIkeaArticleNumber(articleNumber!)}`, store: 'IKEA' },
        rawUrl,
        'ikea-glb',
        {
          modelUrl: ikeaResult.modelUrl,
          articleNumber: formatIkeaArticleNumber(articleNumber!),
          boundsM: ikeaResult.boundsM,
          preferBounds: true,
        }
      );
      const b = ikeaResult.boundsM;
      const checks = crossCheck({
        shape: draft.shape,
        isPlanar: draft.isPlanar,
        modelBoundsCm: b ? { widthCm: b.width * 100, depthCm: b.depth * 100, heightCm: b.height * 100 } : undefined,
        pageData: {},
        textHints: {},
        ai: [],
      });
      return { blocked: false, cached: false, draft: applyChecks(draft, checks) };
    }

    // 3. Fetch product page HTML through SSRF-hardened fetcher
    let htmlRes: Awaited<ReturnType<typeof safeFetch>> | null = null;
    let blockedReason = '';
    try {
      htmlRes = await safeFetch(rawUrl, {
        ...safeFetchOpts,
        timeoutMs: 10_000,
        maxBytes: 5 * 1024 * 1024,
        maxRedirects: 3,
      });

      if (htmlRes.status === 403 || htmlRes.status === 429 || htmlRes.status === 503) {
        blockedReason = `${inferStoreFromUrl(rawUrl) || 'This retailer'} blocked server fetch (HTTP ${htmlRes.status}).`;
      } else if (htmlRes.status >= 400) {
        blockedReason = `Could not fetch page (HTTP ${htmlRes.status}).`;
      } else {
        const snippet = htmlRes.body.toString('utf8', 0, Math.min(htmlRes.body.length, 6000));
        if (BOT_BLOCK_RE.test(snippet) && !snippet.includes('application/ld+json')) {
          blockedReason = `${inferStoreFromUrl(rawUrl) || 'This retailer'} returned a bot-protection challenge.`;
        }
      }
    } catch (err) {
      if (err instanceof SsrfError) {
        return reply.code(400).send({ error: err.message, code: err.code });
      }
      blockedReason = err instanceof Error ? err.message : 'Network error while fetching product page.';
    }

    // Backup: the shop blocked our server → try Bright Data (only when the admin configured it).
    if (blockedReason) {
      const ub = unblockerFor();
      const viaUb = ub ? await ub(rawUrl, 5 * 1024 * 1024) : null;
      if (viaUb) {
        const snippet = viaUb.body.toString('utf8', 0, Math.min(viaUb.body.length, 6000));
        if (!BOT_BLOCK_RE.test(snippet) || snippet.includes('application/ld+json')) {
          htmlRes = viaUb;
          blockedReason = '';
        }
      }
    }

    // If blocked and we didn't get IKEA data, return graceful Quick-Paste fallback
    if (blockedReason && !ikeaResult) {
      return {
        blocked: true,
        fallback: 'quick-paste',
        message: `${inferStoreFromUrl(rawUrl) || 'This shop'} does not let our server read its pages. Open the product page and click the "➕ La Poterie" button in your bookmarks bar. (${blockedReason})`,
        draft: {
          productUrl: rawUrl,
          store: inferStoreFromUrl(rawUrl),
          articleNumber: articleNumber ? formatIkeaArticleNumber(articleNumber) : undefined,
        },
      };
    }

    // IKEA sends retired or mistyped product URLs to a category page ("Tous nos produits").
    // That page's title and price are not this product's, so ignore its HTML.
    const ikeaLeftProductPage = Boolean(
      articleNumber && htmlRes && !blockedReason && !/\/p\//.test(new URL(htmlRes.url).pathname),
    );

    const draft = await draftFromPage({
      rawUrl,
      pageUrl: htmlRes?.url ?? rawUrl,
      html: htmlRes && !blockedReason && !ikeaLeftProductPage ? htmlRes.body.toString('utf8') : '',
      articleNumber,
      officialModel: ikeaResult,
    });

    // Save to cache so re-imports cost $0
    if (cacheKey) {
      db.prepare(`
        INSERT INTO import_cache (cache_key, kind, payload_json, model_url, image_url)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          payload_json = excluded.payload_json,
          model_url = CASE WHEN excluded.model_url != '' THEN excluded.model_url ELSE import_cache.model_url END,
          image_url = CASE WHEN excluded.image_url != '' THEN excluded.image_url ELSE import_cache.image_url END
      `).run(cacheKey, articleNumber ? 'ikea' : 'url', JSON.stringify(draft), draft.modelUrl, draft.imageUrl);
    }

    return { blocked: false, cached: false, draft };
  });

  // Shop button: the user's own browser sends the product page (and IKEA's 3D model + photo).
  // Shops block our datacenter IP, not the user's browser. The draft waits as a "pending import"
  // for that user; their open La Poterie tab picks it up via the live stream and places it.
  const pendingImports = new Map<number, { draft: ImportDraft; at: number }>();
  const PENDING_TTL_MS = 15 * 60 * 1000;

  app.post('/api/import/page', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in to La Poterie first' });
    if (!req.isMultipart()) return reply.code(400).send({ error: 'Expected multipart form data' });

    let rawUrl = '';
    let html = '';
    let glbBuf: Buffer | null = null;
    let imageBuf: Buffer | null = null;
    try {
      for await (const part of req.parts({ limits: { fileSize: MAX_INPUT_GLB_BYTES, files: 3, fields: 4, fieldSize: 4096 } })) {
        if (part.type === 'field') {
          if (part.fieldname === 'url') rawUrl = String(part.value ?? '').trim().slice(0, 2000);
          continue;
        }
        const buf = await part.toBuffer();
        if (part.file.truncated) return reply.code(413).send({ error: `${part.fieldname} is too large` });
        if (part.fieldname === 'html') html = buf.toString('utf8', 0, Math.min(buf.length, 6 * 1024 * 1024));
        else if (part.fieldname === 'glb') glbBuf = buf;
        else if (part.fieldname === 'image') imageBuf = buf;
      }
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Could not read the page' });
    }

    let pageUrl: URL;
    try {
      pageUrl = new URL(rawUrl);
      if (!/^https?:$/.test(pageUrl.protocol)) throw new Error('bad protocol');
    } catch {
      return reply.code(400).send({ error: 'The page address is missing' });
    }
    if (!html.trim()) return reply.code(400).send({ error: 'The page was empty' });

    const articleNumber = isIkeaUrl(rawUrl) ? extractIkeaArticleNumber(rawUrl) ?? undefined : undefined;

    // IKEA's own model, downloaded by the user's browser. Only trusted as true scale for IKEA pages.
    let officialModel: OfficialModel | null = null;
    let otherModel: OfficialModel | null = null;
    if (glbBuf && glbBuf.byteLength > 20 && glbBuf.readUInt32LE(0) === 0x46546c67) {
      try {
        const sanitized = await sanitizeAndOptimizeGlb(glbBuf, uploadPaths.modelsDir);
        const m = { modelUrl: sanitized.modelUrl, boundsM: sanitized.boundsM };
        if (articleNumber) officialModel = m;
        else otherModel = m;
      } catch (err) {
        app.log.warn({ err }, 'shop button: GLB rejected');
      }
    }

    let localImageUrl = '';
    if (imageBuf && imageBuf.byteLength > 0 && imageBuf.byteLength <= 8 * 1024 * 1024) {
      try {
        localImageUrl = await saveLocalThumbnail(imageBuf, uploadPaths.thumbsDir);
      } catch {
        // thumbnail optional
      }
    }

    const draft = await draftFromPage({
      rawUrl,
      pageUrl: rawUrl,
      html,
      articleNumber,
      officialModel,
      localImageUrl,
    });
    // A non-IKEA model has unknown scale: use its mesh, but never its bounds as sizes.
    if (!draft.modelUrl && otherModel && !draft.isPlanar) draft.modelUrl = otherModel.modelUrl;

    pendingImports.set(req.user.id, { draft, at: Date.now() });
    broadcast('import_ready', {});
    // Would the app have to pay for image-to-3D? Not if the shop sent a model, the item is flat, a model for this
    // product was made before (free), or today's limit is used up (then it is not offered at all).
    let mayCostEur = 0;
    const ai3dProvider = !draft.modelUrl && !draft.isPlanar && draft.imageUrl ? getActiveAi3dProvider() : null;
    if (ai3dProvider && getAi3dQuota(db, ai3dProvider).remainingToday > 0) {
      const key = normalizeCacheKey(draft.productUrl ?? '', draft.articleNumber);
      const cached = key
        ? db.prepare("SELECT 1 FROM ai_3d_jobs WHERE cache_key = ? AND status = 'succeeded' AND model_url != '' LIMIT 1").get(key)
        : undefined;
      if (!cached) mayCostEur = AI3D_COST_EUR;
    }

    return reply.code(201).send({
      ok: true,
      name: draft.name,
      questions: draft.checks?.questions.length ?? 0,
      hasModel: Boolean(draft.modelUrl),
      // No shop 3D model, so the app will offer image-to-3D, which costs money (asked there first).
      mayCostEur,
    });
  });

  // The open La Poterie tab claims the user's pending import (first claim wins).
  app.get('/api/import/pending', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const entry = pendingImports.get(req.user.id);
    if (!entry || Date.now() - entry.at > PENDING_TTL_MS) {
      pendingImports.delete(req.user.id);
      return reply.code(204).send();
    }
    pendingImports.delete(req.user.id);
    return { draft: entry.draft };
  });

  // Path B: Quick-Paste Fallback (100% reliable on bot-blocked French stores)
  app.post('/api/import/quick-paste', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as {
      text?: string;
      name?: string;
      store?: string;
      productUrl?: string;
      imageDataUrl?: string;
    };

    const text = String(body.text ?? '').trim();
    const productUrl = String(body.productUrl ?? '').trim();
    if (!text && !body.name?.trim()) {
      return reply.code(400).send({ error: 'Paste product title/specs text or enter a name' });
    }

    // Parse lines: first non-empty line is usually the product title
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsed = parseDimensionsAndPriceFromText(text);

    let name = body.name?.trim() || lines[0]?.slice(0, 80) || 'Imported Item';
    let store = body.store?.trim() || inferStoreFromUrl(productUrl);
    let widthCm = parsed.widthCm;
    let depthCm = parsed.depthCm;
    let heightCm = parsed.heightCm;
    let priceEur = parsed.priceEur;

    // Pasted text is treated like page text: regex values are hints, two models must agree.
    const labelled = parseLabelledDimensionsAndPrice(text);
    const needAi = !labelled.widthCm || !labelled.depthCm || !labelled.heightCm || !labelled.priceEur;
    const aiResults = needAi ? await runAiPair(text.slice(0, 14_000), productUrl) : [];
    if (!body.name?.trim() && !lines[0]) name = aiResults.find((r) => r.ok && r.name)?.name ?? name;

    // Save uploaded/pasted image locally in /data/uploads/small/thumbs/
    let localImageUrl = '';
    if (body.imageDataUrl) {
      const m = String(body.imageDataUrl).match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) {
        return reply.code(400).send({ error: 'Invalid image format (expected PNG, JPEG, or WebP)' });
      }
      const rawBuf = Buffer.from(m[2], 'base64');
      if (rawBuf.byteLength > 8 * 1024 * 1024) {
        return reply.code(400).send({ error: 'Image is too large (max 8 MB)' });
      }
      try {
        localImageUrl = await saveLocalThumbnail(rawBuf, uploadPaths.thumbsDir);
      } catch {
        return reply.code(400).send({ error: 'Could not process pasted image' });
      }
    }

    const articleNumber = extractIkeaArticleNumber(`${productUrl} ${text}`) ?? undefined;
    const baseDraft = buildDraftFromMeta(
      { name, store, widthCm, depthCm, heightCm, priceEur },
      productUrl,
      'quick-paste',
      {
        localImageUrl,
        articleNumber: articleNumber ? formatIkeaArticleNumber(articleNumber) : undefined,
      }
    );
    const checks = crossCheck({
      shape: baseDraft.shape,
      isPlanar: baseDraft.isPlanar,
      // The user copied this text from the shop: labelled sizes count like page data.
      pageData: labelled,
      textHints: parsed,
      ai: aiResults,
    });

    return { draft: applyChecks(baseDraft, checks) };
  });

  // Path C: Manual .glb Upload — streams directly to /data/uploads/.tmp/ (never /tmp or RAM)
  app.post('/api/import/glb', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    const part = await req.file({ limits: { fileSize: MAX_INPUT_GLB_BYTES, files: 1 } });
    if (!part) {
      return reply.code(400).send({ error: 'No .glb file uploaded' });
    }

    const tmpPath = path.join(uploadPaths.tmpDir, `glb-${crypto.randomBytes(8).toString('hex')}.glb`);
    try {
      await pipeline(part.file, fs.createWriteStream(tmpPath));
      if (part.file.truncated) {
        return reply.code(413).send({ error: 'Uploaded .glb exceeds 25 MB limit' });
      }

      const result = await sanitizeAndOptimizeGlb(tmpPath, uploadPaths.modelsDir);
      const baseName = path
        .basename(part.filename || 'Uploaded 3D Model', path.extname(part.filename || ''))
        .replace(/[_-]+/g, ' ')
        .trim()
        .slice(0, 80);

      return {
        modelUrl: result.modelUrl,
        sizeBytes: result.sizeBytes,
        triangleCount: result.triangleCount,
        originalTriangleCount: result.originalTriangleCount,
        texturesResized: result.texturesResized,
        boundsM: result.boundsM,
        suggestedName: baseName || 'Uploaded 3D Model',
        suggestedDimensionsCm: {
          widthCm: Math.max(5, Math.min(1000, Math.round(result.boundsM.width * 100))),
          depthCm: Math.max(5, Math.min(1000, Math.round(result.boundsM.depth * 100))),
          heightCm: Math.max(5, Math.min(500, Math.round(result.boundsM.height * 100))),
        },
      };
    } catch (err) {
      if (err instanceof GlbValidationError) {
        return reply.code(400).send({ error: err.message, code: err.code });
      }
      return reply.code(500).send({ error: err instanceof Error ? err.message : 'Failed to process .glb file' });
    } finally {
      safeUnlink(tmpPath);
    }
  });

  // Path D (Step 1): Parse IKEA Kitchen Planner PDF or pasted article list
  app.post('/api/import/ikea-bulk', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    let rawText = '';
    if (req.isMultipart()) {
      const part = await req.file({ limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
      if (!part) return reply.code(400).send({ error: 'No PDF file uploaded' });

      const tmpPath = path.join(uploadPaths.tmpDir, `pdf-${crypto.randomBytes(8).toString('hex')}.pdf`);
      try {
        await pipeline(part.file, fs.createWriteStream(tmpPath));
        if (part.file.truncated) {
          return reply.code(413).send({ error: 'PDF exceeds 15 MB limit' });
        }
        const pdfBytes = fs.readFileSync(tmpPath);
        if (pdfBytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
          return reply.code(400).send({ error: 'Invalid PDF file (missing %PDF- header)' });
        }
        rawText = await extractTextFromPdfBuffer(new Uint8Array(pdfBytes));
      } catch (err) {
        return reply.code(400).send({
          error: `Could not read PDF: ${err instanceof Error ? err.message : 'invalid PDF'}`,
        });
      } finally {
        safeUnlink(tmpPath);
      }
    } else {
      const body = (req.body ?? {}) as { text?: string };
      rawText = String(body.text ?? '');
    }

    if (!rawText.trim()) {
      return reply.code(400).send({ error: 'Provide an IKEA Kitchen Planner PDF or paste an article list' });
    }

    const items = parseIkeaKitchenList(rawText);
    const totalEur = Math.round(items.reduce((sum, it) => sum + it.unitPriceEur * it.quantity, 0) * 100) / 100;
    const totalUnits = items.reduce((sum, it) => sum + it.quantity, 0);

    return {
      items,
      articleCount: items.length,
      totalUnits,
      totalEur,
    };
  });

  // Path D (Step 2): Commit bulk-imported IKEA items to Catalog and/or House Shopping List
  app.post('/api/import/ikea-bulk/commit', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    const body = (req.body ?? {}) as {
      homeId?: number;
      items?: BulkParsedItem[];
      addToShoppingList?: boolean;
      roomId?: string;
      roomName?: string;
      tryFetchGlb?: boolean;
    };

    const homeId = Number(body.homeId ?? req.user.home_id);
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only import items into House ${req.user.home_id}` });
    }

    const list = Array.isArray(body.items) ? body.items.slice(0, 80) : [];
    if (list.length === 0) {
      return reply.code(400).send({ error: 'No items to import' });
    }

    const roomId = String(body.roomId ?? 'cuisine').trim().slice(0, 60);
    const roomName = String(body.roomName ?? 'Cuisine').trim().slice(0, 60);
    const addToShoppingList = body.addToShoppingList !== false;

    const createdCatalog: ReturnType<typeof mapCatalog>[] = [];
    const createdPlaced: ReturnType<typeof mapPlaced>[] = [];
    let placementIdx = 0;

    for (const raw of list) {
      const name = String(raw.name ?? '').trim().slice(0, 80);
      if (!name) continue;
      const qty = Math.max(1, Math.min(20, Math.round(Number(raw.quantity) || 1)));
      const unitPrice = Math.max(0, Math.min(100_000, Number(raw.unitPriceEur) || 0));
      const artDigits = String(raw.articleNumber ?? '').replace(/\D/g, '');
      const sourceKey = artDigits.length === 8 ? `ikea:${artDigits}` : '';

      // Reuse existing catalog item by source_key if already imported
      let catRow = sourceKey
        ? (db.prepare('SELECT * FROM catalog_items WHERE source_key = ?').get(sourceKey) as unknown as CatalogItemRow | undefined)
        : undefined;

      if (!catRow) {
        let modelUrl = '';
        let imageUrl = '';
        if (body.tryFetchGlb && artDigits.length === 8) {
          const ikeaData = await tryFetchIkeaOfficialGlb(artDigits, uploadPaths, safeFetchOpts);
          if (ikeaData) {
            modelUrl = ikeaData.modelUrl;
            imageUrl = ikeaData.imageUrl ?? '';
          }
        }

        const inferred = inferMountAndShape(name, raw.category || 'Kitchen');
        const mountType = raw.mountType === 'wall' || raw.mountType === 'ceiling' ? raw.mountType : inferred.mountType;
        const widthCm = Math.max(5, Math.min(500, Math.round(Number(raw.widthCm) || 60)));
        const depthCm = Math.max(1, Math.min(500, Math.round(Number(raw.depthCm) || 60)));
        const heightCm = Math.max(1, Math.min(400, Math.round(Number(raw.heightCm) || 88)));
        const id = `ikea-${artDigits || crypto.randomBytes(4).toString('hex')}-${crypto.randomBytes(2).toString('hex')}`;
        const productUrl =
          raw.productUrl && /^https?:\/\//.test(raw.productUrl)
            ? raw.productUrl.slice(0, 500)
            : artDigits
              ? `https://www.ikea.com/fr/fr/search/?q=${artDigits}`
              : '';

        db.prepare(`
          INSERT INTO catalog_items (
            id, name, category, store, mount_type, ceiling_mount, default_drop_cm,
            width_cm, depth_cm, height_cm, price_eur, color, shape, is_planar,
            image_url, product_url, model_url, model_rotation_y, source_key, is_starter, created_by
          ) VALUES (?, ?, ?, 'IKEA', ?, 'flush', 0, ?, ?, ?, ?, '#e9e5de', ?, ?, ?, ?, ?, 0, ?, 0, ?)
        `).run(
          id,
          name,
          raw.category || 'Kitchen',
          mountType,
          widthCm,
          depthCm,
          heightCm,
          unitPrice,
          raw.shape || inferred.shape,
          inferred.isPlanar ? 1 : 0,
          imageUrl,
          productUrl,
          modelUrl,
          sourceKey,
          req.user.id
        );

        catRow = db.prepare('SELECT * FROM catalog_items WHERE id = ?').get(id) as unknown as CatalogItemRow;
        const catDto = mapCatalog(catRow);
        createdCatalog.push(catDto);
        broadcast('catalog_created', { item: catDto });
      }

      if (addToShoppingList) {
        for (let q = 0; q < qty; q++) {
          // Arrange neatly in a staging row so cabinets don't overlap on top of each other
          const col = placementIdx % 5;
          const row = Math.floor(placementIdx / 5);
          const x = Number((-1.6 + col * 0.75).toFixed(3));
          const z = Number((-2.0 + row * 0.85).toFixed(3));
          const y = catRow.mount_type === 'wall' ? 1.55 : 0.04;
          placementIdx++;

          const res = db.prepare(`
            INSERT INTO placed_items (
              home_id, catalog_item_id, name, category, store,
              mount_type, ceiling_mount, drop_cm, room_id, room_name,
              x, y, z, rotation_y, width_cm, depth_cm, height_cm,
              color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
              status, notes, is_locked, placed_by_id, placed_by_name, version
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Idea', ?, 0, ?, ?, 1)
          `).run(
            homeId,
            catRow.id,
            catRow.name,
            catRow.category,
            catRow.store,
            catRow.mount_type,
            catRow.ceiling_mount,
            catRow.default_drop_cm,
            roomId,
            roomName,
            x,
            y,
            z,
            catRow.width_cm,
            catRow.depth_cm,
            catRow.height_cm,
            catRow.color,
            catRow.shape,
            catRow.is_planar,
            catRow.image_url,
            catRow.product_url,
            catRow.model_url,
            catRow.model_rotation_y,
            unitPrice || catRow.price_eur,
            artDigits ? `IKEA art. ${formatIkeaArticleNumber(artDigits)}` : 'Imported from IKEA Kitchen Planner',
            req.user.id,
            req.user.display_name
          );

          const placedRow = db
            .prepare('SELECT * FROM placed_items WHERE id = ?')
            .get(res.lastInsertRowid) as unknown as PlacedItemRow;
          const placedDto = mapPlaced(placedRow);
          createdPlaced.push(placedDto);
          broadcast('item_created', { item: placedDto });
        }
      }
    }

    return reply.code(201).send({
      catalogCreated: createdCatalog.length,
      placedCreated: createdPlaced.length,
      catalogItems: createdCatalog,
      placedItems: createdPlaced,
    });
  });

  // Path E (Step 1): Auto-layout an IKEA Kitchen Planner JSON, PDF, or article list into House 9 / House 11 kitchen 3D coordinates
  app.post('/api/import/ikea-kitchen-layout', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    let homeId = Number(req.user.home_id);
    let rawText = '';
    let plannerJson = '';
    let bulkItems: BulkParsedItem[] | null = null;

    if (req.isMultipart()) {
      const part = await req.file({ limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
      if (!part) return reply.code(400).send({ error: 'No file uploaded' });
      const fields = part.fields as Record<string, { value?: string } | undefined>;
      if (fields?.homeId?.value) homeId = Number(fields.homeId.value);

      const tmpPath = path.join(uploadPaths.tmpDir, `ikea-layout-${crypto.randomBytes(8).toString('hex')}`);
      try {
        await pipeline(part.file, fs.createWriteStream(tmpPath));
        if (part.file.truncated) {
          return reply.code(413).send({ error: 'Uploaded file exceeds 15 MB limit' });
        }
        const bytes = fs.readFileSync(tmpPath);
        if (bytes.subarray(0, 5).toString('ascii') === '%PDF-') {
          rawText = await extractTextFromPdfBuffer(new Uint8Array(bytes));
        } else {
          const utf8 = bytes.toString('utf8').trim();
          if (utf8.startsWith('{') || utf8.startsWith('[')) {
            plannerJson = utf8;
          } else {
            rawText = utf8;
          }
        }
      } catch (err) {
        return reply.code(400).send({
          error: `Could not read uploaded file: ${err instanceof Error ? err.message : 'invalid file'}`,
        });
      } finally {
        safeUnlink(tmpPath);
      }
    } else {
      const body = (req.body ?? {}) as {
        homeId?: number;
        text?: string;
        plannerJson?: string;
        bulkItems?: BulkParsedItem[];
      };
      if (body.homeId !== undefined) homeId = Number(body.homeId);
      plannerJson = String(body.plannerJson ?? '').trim();
      rawText = String(body.text ?? '').trim();
      if (Array.isArray(body.bulkItems) && body.bulkItems.length > 0) {
        bulkItems = body.bulkItems;
      }
      if (!plannerJson && (rawText.startsWith('{') || rawText.startsWith('['))) {
        plannerJson = rawText;
      }
    }

    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only plan a kitchen for House ${req.user.home_id}` });
    }

    if (plannerJson) {
      const fromJson = parseIkeaPlannerJson(plannerJson, homeId);
      if (fromJson && fromJson.units.length > 0) {
        return fromJson;
      }
      if (!rawText && !bulkItems) {
        return reply.code(400).send({
          error: 'Could not find IKEA cabinet items in that JSON. Paste a Planner JSON export, PDF, or article list.',
        });
      }
    }

    const parsedBulk = bulkItems ?? parseIkeaKitchenList(rawText);
    if (!parsedBulk || parsedBulk.length === 0) {
      return reply.code(400).send({
        error: 'No IKEA items found. Upload an IKEA Kitchen Planner PDF, paste a Planner JSON, or paste article numbers.',
      });
    }

    return autoAssembleIkeaKitchen(parsedBulk, homeId);
  });

  // Path E (Step 2): Commit planned IKEA 3D kitchen units atomically into Catalog + Placed Items
  app.post('/api/import/ikea-kitchen-layout/commit', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    const body = (req.body ?? {}) as {
      homeId?: number;
      units?: PlannedKitchenUnit[];
      replaceExistingKitchen?: boolean;
      tryFetchGlb?: boolean;
    };

    const homeId = Number(body.homeId ?? req.user.home_id);
    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'homeId must be 9 or 11' });
    }
    if (!canEditHome(req.user, homeId)) {
      return reply.code(403).send({ error: `You can only import a kitchen into House ${req.user.home_id}` });
    }

    const units = Array.isArray(body.units) ? body.units.slice(0, 120) : [];
    if (units.length === 0) {
      return reply.code(400).send({ error: 'No kitchen units to import' });
    }

    const zone = KITCHEN_ZONES[homeId];
    const replaceExistingKitchen = Boolean(body.replaceExistingKitchen);
    const tryFetchGlb = body.tryFetchGlb !== false;

    const deletedIds: number[] = [];
    if (replaceExistingKitchen) {
      const existing = db
        .prepare(
          `SELECT id FROM placed_items
           WHERE home_id = ? AND room_id = ? AND is_locked = 0
             AND (lower(category) = 'kitchen' OR shape IN ('kitchen-cabinet', 'kitchen-island', 'fridge', 'stove', 'stool'))`
        )
        .all(homeId, zone.roomId) as Array<{ id: number }>;
      for (const row of existing) {
        db.prepare('DELETE FROM placed_items WHERE id = ?').run(row.id);
        deletedIds.push(row.id);
        broadcast('item_deleted', { id: row.id, homeId });
      }
    }

    const createdCatalog: ReturnType<typeof mapCatalog>[] = [];
    const createdPlaced: ReturnType<typeof mapPlaced>[] = [];
    const glbCache = new Map<string, { modelUrl: string; imageUrl: string }>();

    for (const u of units) {
      const artDigits = String(u.articleNumber ?? '').replace(/\D/g, '');
      const sourceKey = artDigits.length === 8 ? `ikea:${artDigits}` : '';
      const name = String(u.name ?? 'IKEA METOD Unit').trim().slice(0, 120) || 'IKEA METOD Unit';
      const widthCm = Math.max(15, Math.min(400, Number(u.widthCm) || 60));
      const depthCm = Math.max(15, Math.min(250, Number(u.depthCm) || 62));
      const heightCm = Math.max(10, Math.min(280, Number(u.heightCm) || 88));
      const unitPrice = Math.max(0, Number(u.unitPriceEur) || 0);
      const mountType = u.mountType === 'wall' ? 'wall' : 'floor';
      const shape = String(u.shape || 'kitchen-cabinet').slice(0, 40);
      const color = String(u.color || '#ebe6dc').slice(0, 20);

      let catRow = sourceKey
        ? (db
            .prepare('SELECT * FROM catalog_items WHERE source_key = ?')
            .get(sourceKey) as unknown as CatalogItemRow | undefined)
        : undefined;

      if (!catRow) {
        let modelUrl = '';
        let imageUrl = '';
        if (tryFetchGlb && artDigits.length === 8 && u.placeIn3d !== false) {
          if (glbCache.has(artDigits)) {
            const cached = glbCache.get(artDigits)!;
            modelUrl = cached.modelUrl;
            imageUrl = cached.imageUrl;
          } else {
            const ikeaData = await tryFetchIkeaOfficialGlb(artDigits, uploadPaths, safeFetchOpts);
            if (ikeaData) {
              modelUrl = ikeaData.modelUrl;
              imageUrl = ikeaData.imageUrl ?? '';
            }
            glbCache.set(artDigits, { modelUrl, imageUrl });
          }
        }

        const catId = `ikea-k-${artDigits || crypto.randomBytes(4).toString('hex')}-${crypto.randomBytes(2).toString('hex')}`;
        const productUrl = artDigits.length === 8 ? `https://www.ikea.com/fr/fr/search/?q=${artDigits}` : '';

        db.prepare(`
          INSERT INTO catalog_items (
            id, name, category, store, mount_type, ceiling_mount, default_drop_cm,
            width_cm, depth_cm, height_cm, price_eur, color, shape, is_planar,
            image_url, product_url, model_url, model_rotation_y, source_key, is_starter, created_by
          ) VALUES (?, ?, 'Kitchen', 'IKEA', ?, 'flush', 0, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, 0, ?)
        `).run(
          catId,
          name,
          mountType,
          widthCm,
          depthCm,
          heightCm,
          unitPrice,
          color,
          shape,
          imageUrl,
          productUrl,
          modelUrl,
          sourceKey,
          req.user.id
        );

        catRow = db.prepare('SELECT * FROM catalog_items WHERE id = ?').get(catId) as unknown as CatalogItemRow;
        createdCatalog.push(mapCatalog(catRow));
      }

      if (u.placeIn3d === false) continue;

      const x = Number.isFinite(Number(u.x)) ? Number(u.x) : zone.islandCenter.x;
      const y = Number.isFinite(Number(u.y)) ? Number(u.y) : mountType === 'wall' ? 1.48 : 0.04;
      const z = Number.isFinite(Number(u.z)) ? Number(u.z) : zone.islandCenter.z;
      const rotationY = Number.isFinite(Number(u.rotationY)) ? Number(u.rotationY) : 0;

      const res = db.prepare(`
        INSERT INTO placed_items (
          home_id, catalog_item_id, name, category, store,
          mount_type, ceiling_mount, drop_cm, room_id, room_name,
          x, y, z, rotation_y, width_cm, depth_cm, height_cm,
          color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
          status, notes, is_locked, placed_by_id, placed_by_name, version
        ) VALUES (?, ?, ?, 'Kitchen', 'IKEA', ?, 'flush', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, 'Idea', ?, 0, ?, ?, 1)
      `).run(
        homeId,
        catRow.id,
        name,
        mountType,
        zone.roomId,
        zone.roomName,
        x,
        y,
        z,
        rotationY,
        widthCm,
        depthCm,
        heightCm,
        color,
        shape,
        catRow.image_url,
        catRow.product_url,
        catRow.model_url,
        unitPrice || catRow.price_eur,
        artDigits ? `IKEA Kitchen art. ${formatIkeaArticleNumber(artDigits)}` : 'Imported via IKEA 3D Kitchen Auto-Layout',
        req.user.id,
        req.user.display_name
      );

      const placedRow = db
        .prepare('SELECT * FROM placed_items WHERE id = ?')
        .get(res.lastInsertRowid) as unknown as PlacedItemRow;
      const placedDto = mapPlaced(placedRow);
      createdPlaced.push(placedDto);
      broadcast('item_created', { item: placedDto });
    }

    return reply.code(201).send({
      homeId,
      roomId: zone.roomId,
      roomName: zone.roomName,
      replacedCount: deletedIds.length,
      catalogCreated: createdCatalog.length,
      placedCreated: createdPlaced.length,
      catalogItems: createdCatalog,
      placedItems: createdPlaced,
    });
  });

  // On-demand AI Image-to-3D (Tripo3D / Meshy) with planar guard, URL cache & 15 jobs/day global cap
  app.post('/api/import/ai-3d', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });

    const body = (req.body ?? {}) as {
      imageUrl?: string;
      productUrl?: string;
      articleNumber?: string;
      name?: string;
      category?: string;
      shape?: string;
      isPlanar?: boolean;
      /** The person saw the cost and said yes. Required for every paid (non-cached) job. */
      confirmCost?: boolean;
    };

    // 1. Planar item guard ($0 procedural frames/rugs — NEVER send to AI 3D)
    const planarCheck = detectPlanarItem(String(body.name ?? ''), String(body.category ?? ''), String(body.shape ?? ''));
    if (body.isPlanar || planarCheck.isPlanar) {
      return reply.code(400).send({
        error: 'Planar items (rugs, paintings, mirrors, TVs) render as crisp procedural frames/planes ($0) and are not sent to AI 3D.',
        code: 'PLANAR_NOT_ALLOWED',
      });
    }

    // 2. Resolve local image bytes (either /uploads/small/thumbs/... or data:image/...)
    const resolvedImage = resolveImageInputToBuffer(String(body.imageUrl ?? ''), uploadPaths);
    if (!resolvedImage) {
      return reply.code(400).send({ error: 'A product image is required to generate an AI 3D model' });
    }

    // 3. Cache check (normalized URL / IKEA article ID / image hash) -> costs $0 & skips quota!
    const imgHash = crypto.createHash('sha256').update(resolvedImage.buffer).digest('hex').slice(0, 24);
    const cacheKey = normalizeCacheKey(String(body.productUrl ?? ''), body.articleNumber) || `img:${imgHash}`;

    const cachedJob = db
      .prepare("SELECT * FROM ai_3d_jobs WHERE cache_key = ? AND status = 'succeeded' AND model_url != '' ORDER BY created_at DESC LIMIT 1")
      .get(cacheKey) as unknown as Ai3dJobRow | undefined;

    if (cachedJob) {
      const quota = getAi3dQuota(db, getActiveAi3dProvider());
      return {
        cached: true,
        job: mapJobDto(cachedJob),
        quota,
      };
    }

    // 4. Enforce global daily cap across ALL users (default 15 jobs/day)
    const provider = getActiveAi3dProvider();
    const quota = getAi3dQuota(db, provider);
    if (quota.usedToday >= quota.dailyCap) {
      return reply.code(429).send({
        error: `Global daily AI 3D limit reached (${quota.usedToday}/${quota.dailyCap} jobs used today). Try again tomorrow or upload a .glb directly.`,
        code: 'DAILY_CAP_REACHED',
        quota,
      });
    }

    // 5. Require configured provider
    if (!provider) {
      return reply.code(503).send({
        error: 'AI 3D generation is not configured yet (add a Tripo3D or Meshy API key in Super Admin → AI & API Keys).',
        code: 'AI_3D_NOT_CONFIGURED',
        quota,
      });
    }

    // 6. Paid job: never spend without an explicit yes from the person (Menno 16/12). Cached results above are free.
    if (body.confirmCost !== true) {
      return reply.code(402).send({
        error: `Making a 3D model from the photo costs about €${AI3D_COST_EUR.toFixed(2)}. Please confirm first.`,
        code: 'COST_CONFIRMATION_REQUIRED',
        costEur: AI3D_COST_EUR,
        quota,
      });
    }

    // 7. Start AI 3D job & record against today's global quota
    const jobId = `ai3d-${crypto.randomBytes(6).toString('hex')}`;
    db.prepare(`
      INSERT INTO ai_3d_jobs (id, user_id, home_id, provider, provider_task_id, cache_key, status, counted_toward_quota)
      VALUES (?, ?, ?, ?, '', ?, 'processing', 1)
    `).run(jobId, req.user.id, req.user.home_id, provider.name, cacheKey);

    try {
      const started = await provider.startJob(resolvedImage.buffer, resolvedImage.mimeType);
      db.prepare(`
        UPDATE ai_3d_jobs SET provider_task_id = ?, updated_at = datetime('now') WHERE id = ?
      `).run(started.providerTaskId, jobId);

      let jobRow = db.prepare('SELECT * FROM ai_3d_jobs WHERE id = ?').get(jobId) as unknown as Ai3dJobRow;
      if (started.immediateGlbBytes) {
        jobRow = await finalizeAi3dJob(db, jobRow, uploadPaths, { glbBytes: started.immediateGlbBytes });
      }

      return reply.code(202).send({
        cached: false,
        job: mapJobDto(jobRow),
        quota: getAi3dQuota(db, provider),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start AI 3D job';
      db.prepare(`
        UPDATE ai_3d_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?
      `).run(msg.slice(0, 400), jobId);
      const failedRow = db.prepare('SELECT * FROM ai_3d_jobs WHERE id = ?').get(jobId) as unknown as Ai3dJobRow;
      return reply.code(502).send({
        error: msg,
        job: mapJobDto(failedRow),
        quota: getAi3dQuota(db, provider),
      });
    }
  });

  // Poll AI 3D job status
  app.get('/api/import/ai-3d/:jobId', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const { jobId } = req.params as { jobId: string };
    let job = db.prepare('SELECT * FROM ai_3d_jobs WHERE id = ?').get(jobId) as unknown as Ai3dJobRow | undefined;
    if (!job) return reply.code(404).send({ error: 'AI 3D job not found' });
    if (!canEditHome(req.user, job.home_id) && !req.user.is_admin) {
      return reply.code(403).send({ error: 'You can only view AI 3D jobs for your own house' });
    }

    const provider = getActiveAi3dProvider();
    if ((job.status === 'queued' || job.status === 'processing') && provider && job.provider_task_id) {
      try {
        const poll = await provider.pollJob(job.provider_task_id);
        if (poll.status === 'succeeded') {
          job = await finalizeAi3dJob(db, job, uploadPaths, poll);
        } else if (poll.status === 'failed') {
          db.prepare(`
            UPDATE ai_3d_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?
          `).run(poll.error.slice(0, 400), job.id);
          job = db.prepare('SELECT * FROM ai_3d_jobs WHERE id = ?').get(job.id) as unknown as Ai3dJobRow;
        }
      } catch (err) {
        // Transient poll error: keep processing status so client retries
        app.log.warn({ err, jobId }, 'AI 3D poll failed');
      }
    }

    return {
      job: mapJobDto(job),
      quota: getAi3dQuota(db, provider),
    };
  });
}
