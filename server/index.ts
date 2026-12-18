import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { findUserByEmail, initDb, isEmailTaken, type UserRow } from './db.js';
import { registerItemRoutes } from './routes/items.js';
import { registerScenarioRoutes } from './routes/scenarios.js';
import { MAX_SPLAT_UPLOAD_BYTES, registerSplatRoutes } from './routes/splats.js';
import { listDroneCaptures, registerDroneRoutes } from './routes/drone.js';
import { registerImporterRoutes } from './routes/importer.js';
import { registerAccountRoutes } from './routes/account.js';
import { registerBookmarkRoutes } from './routes/bookmarks.js';
import { registerFixtureRoutes } from './routes/fixtures.js';

import { registerFinishRoutes } from './routes/finishes.js';

import { registerGardenRoutes } from './routes/garden.js';
import { initUploadPaths } from './lib/storage.js';
import type { SafeFetchOptions } from './lib/ssrf-fetch.js';
import type { Ai3dProviderAdapter } from './lib/ai3d.js';
import type { TemEmailSender } from './lib/email-tem.js';
import {
  fetchOpenRouterModels,
  getAdminSettingsView,
  updateAdminSettings,
  type AdminSettingsPatch,
} from './lib/settings.js';
import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  getUserBySession,
  hashPassword,
  isSuperAdmin,
  pruneExpiredSessions,
  sanitizeUser,
  verifyPassword,
  verifyPasswordDummy,
} from './auth.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: UserRow | null;
  }
}

const ROBOTS_TXT = [
  '# Private family site — indexing, search engines, and AI scrapers disallowed',
  'User-agent: *',
  'Disallow: /',
  '',
  'User-agent: GPTBot',
  'Disallow: /',
  'User-agent: ChatGPT-User',
  'Disallow: /',
  'User-agent: CCBot',
  'Disallow: /',
  'User-agent: ClaudeBot',
  'Disallow: /',
  'User-agent: anthropic-ai',
  'Disallow: /',
  'User-agent: Google-Extended',
  'Disallow: /',
  'User-agent: PerplexityBot',
  'Disallow: /',
  'User-agent: Bytespider',
  'Disallow: /',
  'User-agent: Applebot-Extended',
  'Disallow: /',
  'User-agent: Amazonbot',
  'Disallow: /',
  'User-agent: Meta-ExternalAgent',
  'Disallow: /',
  'User-agent: FacebookBot',
  'Disallow: /',
  'User-agent: Diffbot',
  'Disallow: /',
  '',
].join('\n');

export interface BuildAppOptions {
  dbPath?: string;
  rootDir?: string;
  uploadsDir?: string;
  safeFetchOpts?: SafeFetchOptions;
  ai3dAdapter?: Ai3dProviderAdapter | null;
  /** Test hook: replaces OpenRouter chat calls in the importer. */
  openRouterFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Test hook: replaces Bright Data calls in the importer. */
  unblockerFetch?: (url: string, init: RequestInit) => Promise<Response>;
  oauthFetch?: typeof fetch;
  emailSender?: TemEmailSender;
}

export async function buildApp(opts: BuildAppOptions = {}) {
  const rootDir = opts.rootDir ?? process.cwd();
  const dbPath = opts.dbPath ?? process.env.DB_PATH ?? path.join(rootDir, 'data/dev/lapoterie.db');
  const uploadsRoot = opts.uploadsDir ?? process.env.UPLOADS_DIR ?? path.join(path.dirname(dbPath), 'uploads');
  const db = initDb(dbPath, rootDir);
  const uploadPaths = initUploadPaths(dbPath, uploadsRoot);
  const isProd = process.env.NODE_ENV === 'production';

  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
    bodyLimit: 12 * 1024 * 1024,
    trustProxy: isProd || process.env.TRUST_PROXY === '1',
  });
  app.decorateRequest('user', null);

  pruneExpiredSessions(db);

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      fileSize: MAX_SPLAT_UPLOAD_BYTES,
      files: 1,
      fields: 20,
    },
  });
  await app.register(rateLimit, { global: false });

  // Block search engine indexing & AI scraping + baseline security headers on every response
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, noimageindex');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    return payload;
  });

  // Attach authenticated user to every request and update last_seen_at (throttled to 60s)
  app.addHook('onRequest', async (req) => {
    const token = req.cookies?.[SESSION_COOKIE];
    req.user = getUserBySession(db, token);
    if (req.user && req.url.startsWith('/api/')) {
      const last = req.user.last_seen_at ? Date.parse(`${req.user.last_seen_at.replace(' ', 'T')}Z`) : 0;
      if (!last || Date.now() - last > 60_000) {
        db.prepare("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(req.user.id);
      }
    }
  });

  // CSRF protection: block cross-site Sec-Fetch-Site and verify Origin/Referer against Host only
  app.addHook('preHandler', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const fetchSite = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase();
    if (fetchSite === 'cross-site') {
      return reply.code(403).send({ error: 'Cross-site request blocked' });
    }
    const reqHost = req.headers.host ? String(req.headers.host).split(',')[0].trim().toLowerCase() : '';
    const origin = req.headers.origin;
    if (origin) {
      try {
        const originHost = new URL(origin).host.toLowerCase();
        if (reqHost && originHost !== reqHost) {
          return reply.code(403).send({ error: 'Cross-origin request blocked' });
        }
      } catch {
        return reply.code(403).send({ error: 'Invalid Origin header' });
      }
      return;
    }
    const referer = req.headers.referer;
    if (referer && reqHost) {
      try {
        const refererHost = new URL(referer).host.toLowerCase();
        if (refererHost !== reqHost) {
          return reply.code(403).send({ error: 'Cross-origin request blocked' });
        }
      } catch {
        return reply.code(403).send({ error: 'Invalid Referer header' });
      }
    }
  });

  // Strict robots.txt
  app.get('/robots.txt', async (_req, reply) => {
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    return ROBOTS_TXT;
  });

  // Healthcheck
  app.get('/health', async () => {
    db.prepare('SELECT 1').get();
    return { ok: true, service: 'lapoterie' };
  });

  // Auth routes
  app.post('/api/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '5 minutes' } },
  }, async (req, reply) => {
    const body = (req.body ?? {}) as { identifier?: string; password?: string };
    const identifier = String(body.identifier ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    if (!identifier || !password || identifier.length > 120 || password.length > 256) {
      return reply.code(400).send({ error: 'Email/name and password are required' });
    }
    const user =
      (db
        .prepare('SELECT * FROM users WHERE lower(username) = ?')
        .get(identifier) as unknown as UserRow | undefined) ?? findUserByEmail(db, identifier);

    if (!user || !user.password_hash.trim()) {
      verifyPasswordDummy(password);
      return reply.code(401).send({ error: 'Invalid credentials' });
    }
    if (!verifyPassword(password, user.password_hash)) {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }

    db.prepare("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(user.id);
    const { token, expiresAt } = createSession(db, user.id);
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      expires: expiresAt,
    });
    return { user: sanitizeUser(user) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    deleteSession(db, req.cookies?.[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // Returns current user (or null for public view-only visitors) + eye-height presets (no emails!)
  app.get('/api/auth/me', async (req) => {
    const family = (db.prepare(
      'SELECT id, display_name, home_id, eye_height_m FROM users WHERE is_core = 1 ORDER BY home_id, id'
    ).all() as Array<{ id: number; display_name: string; home_id: number; eye_height_m: number }>).map((u) => ({
      id: u.id,
      displayName: u.display_name,
      homeId: u.home_id,
      eyeHeightM: u.eye_height_m,
    }));
    return {
      user: req.user ? sanitizeUser(req.user) : null,
      family,
    };
  });

  app.patch('/api/auth/profile', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as { eyeHeightM?: number; walkSpeedMps?: number };
    const eyeHeight = typeof body.eyeHeightM === 'number'
      ? Math.max(1.2, Math.min(2.1, body.eyeHeightM))
      : req.user.eye_height_m;
    const walkSpeed = typeof body.walkSpeedMps === 'number'
      ? Math.max(0.4, Math.min(10.0, body.walkSpeedMps))
      : req.user.walk_speed_mps;

    db.prepare('UPDATE users SET eye_height_m = ?, walk_speed_mps = ? WHERE id = ?')
      .run(eyeHeight, walkSpeed, req.user.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id) as unknown as UserRow;
    return { user: sanitizeUser(updated) };
  });

  // Per-house editor management: House 9 editors manage House 9; House 11 editors manage House 11
  app.get('/api/house/editors', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const rows = db.prepare(
      'SELECT * FROM users WHERE home_id = ? ORDER BY is_core DESC, id ASC'
    ).all(req.user.home_id) as unknown as UserRow[];
    return {
      homeId: req.user.home_id,
      editors: rows.map((u) => ({
        ...sanitizeUser(u),
        isCore: Boolean(u.is_core),
      })),
    };
  });

  app.post('/api/house/editors', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const body = (req.body ?? {}) as { displayName?: string; email?: string; password?: string };
    const displayName = String(body.displayName ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');

    if (!displayName || displayName.length > 40) {
      return reply.code(400).send({ error: 'Display name is required (max 40 chars)' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply.code(400).send({ error: 'Valid email address is required' });
    }
    if (password.length < 8) {
      return reply.code(400).send({ error: 'Password must be at least 8 characters' });
    }

    if (isEmailTaken(db, email)) {
      return reply.code(409).send({ error: 'An account with this email already exists' });
    }

    const baseUsername = email.split('@')[0].replace(/[^a-z0-9_-]/g, '') || 'editor';
    const username = `${baseUsername}-${Date.now().toString(36).slice(-4)}`;
    // Strictly bind new editor to the logged-in user's own home_id!
    const res = db.prepare(`
      INSERT INTO users (username, email, display_name, password_hash, home_id, is_admin, is_core, must_change_password)
      VALUES (?, ?, ?, ?, ?, 0, 0, 1)
    `).run(username, email, displayName, hashPassword(password), req.user.home_id);

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(res.lastInsertRowid) as unknown as UserRow;
    return reply.code(201).send({ editor: { ...sanitizeUser(created), isCore: false } });
  });

  app.delete('/api/house/editors/:id', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    const targetId = Number((req.params as { id: string }).id);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as unknown as UserRow | undefined;
    if (!target) return reply.code(404).send({ error: 'Editor not found' });
    if (target.home_id !== req.user.home_id) {
      return reply.code(403).send({ error: 'You can only manage editors for your own house' });
    }
    if (target.is_core) {
      return reply.code(400).send({ error: 'Core family accounts cannot be deleted' });
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    return { ok: true };
  });

  // Account settings, Super Admin console, Google OAuth 2.0, and Scaleway TEM routes
  registerAccountRoutes(app, db, {
    dbPath,
    uploadsRoot,
    isProd,
    oauthFetch: opts.oauthFetch,
    emailSender: opts.emailSender,
  });

  // Super Admin only (Menno / SUPER_ADMIN_EMAIL): password reset & AI API key settings
  app.post('/api/admin/reset-password', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    if (!isSuperAdmin(req.user)) return reply.code(403).send({ error: 'Super admin only' });
    const body = (req.body ?? {}) as { userId?: number; newPassword?: string };
    const newPassword = String(body.newPassword ?? '');
    if (!body.userId || newPassword.length < 8) {
      return reply.code(400).send({ error: 'Valid userId and password (min 8 chars) required' });
    }
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(body.userId) as { id: number } | undefined;
    if (!target) return reply.code(404).send({ error: 'User not found' });

    // An admin-set password is temporary: the user must choose their own at next sign-in.
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(
      hashPassword(newPassword),
      target.id
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    return { ok: true };
  });

  app.get('/api/admin/settings', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    if (!isSuperAdmin(req.user)) return reply.code(403).send({ error: 'Super admin only' });
    reply.header('Cache-Control', 'no-store');
    return { settings: getAdminSettingsView(db) };
  });

  app.patch('/api/admin/settings', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    if (!isSuperAdmin(req.user)) return reply.code(403).send({ error: 'Super admin only' });
    reply.header('Cache-Control', 'no-store');
    const body = (req.body ?? {}) as AdminSettingsPatch;
    const result = updateAdminSettings(db, req.user.id, body);
    if (!result.ok) {
      return reply.code(400).send({ error: result.error });
    }
    return { ok: true, settings: result.settings };
  });

  app.get('/api/admin/openrouter-models', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in required' });
    if (!isSuperAdmin(req.user)) return reply.code(403).send({ error: 'Super admin only' });
    const q = (req.query ?? {}) as { refresh?: string };
    const forceRefresh = q.refresh === '1' || q.refresh === 'true';
    const data = await fetchOpenRouterModels({ forceRefresh });
    reply.header('Cache-Control', data.degraded ? 'no-store' : 'private, max-age=300');
    return data;
  });

  // Public read-only site data (allows non-logged-in View / Walkthrough Mode)
  const readSiteJson = (file: string) =>
    JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site', file), 'utf8'));
  const baseSiteConfig = readSiteJson('site_config.json');
  const cachedSiteContext = readSiteJson('site_context.json');
  // Embankments live in site_context.json but change ground height, so they travel with the
  // terrain: every client height sampler then sees the same banks (server/lib/terrainHeight.ts).
  const cachedTerrain = {
    ...readSiteJson('terrain.json'),
    embankments: Array.isArray(cachedSiteContext.embankments) ? cachedSiteContext.embankments : [],
    // Hugelswales from the GardenLayer import (scripts/import-gardenlayer.mjs) shape the ground too.
    earthworks: Array.isArray(cachedSiteContext.gardenPlan?.earthworks) ? cachedSiteContext.gardenPlan.earthworks : [],
  };
  // Content-hash each house GLB so the client requests `house{id}.glb?v=<hash>`.
  // A deploy with a changed model gets a new URL, so no browser keeps rendering
  // a stale model against fresh collision walls from /api/site.
  const modelHash = (file: string): string | undefined => {
    const p = path.resolve(rootDir, 'protected-assets/models', file);
    if (!fs.existsSync(p)) return undefined;
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 12);
  };
  const cachedHouses = [readSiteJson('house9.json'), readSiteJson('house11.json')].map((h) => {
    const modelVersion = modelHash(`house${h.id}.glb`);
    return modelVersion ? { ...h, modelVersion } : h;
  });

  app.get('/api/site', async (_req, reply) => {
    const dbCaptures = listDroneCaptures(db);
    const siteConfig =
      dbCaptures.length > 0 ? { ...baseSiteConfig, droneCaptures: dbCaptures } : baseSiteConfig;
    reply.header('Cache-Control', 'private, no-cache');
    return {
      siteConfig,
      terrain: cachedTerrain,
      siteContext: cachedSiteContext,
      houses: cachedHouses,
    };
  });

  // Phase 1B: Starter library, custom catalog, placed items & SSE live sync
  const { broadcast } = registerItemRoutes(app, db);

  // Wave 5: Saved Design Scenarios ("Option A vs Option B")
  registerScenarioRoutes(app, db, broadcast);

  // Wave 5: Interior Material & Finish Studio (per-room SQLite persistence)
  registerFinishRoutes(app, db, { rootDir, broadcast });

  // Wave 5: Outdoor Garden & Landscaping Studio
  registerGardenRoutes(app, db, rootDir, broadcast);

  // Phase 1C: Smart IKEA / Web / Quick-Paste / Bulk / AI 3D Importer
  registerImporterRoutes(app, db, {
    uploadPaths,
    broadcast,
    safeFetchOpts: opts.safeFetchOpts,
    ai3dAdapter: opts.ai3dAdapter,
    openRouterFetch: opts.openRouterFetch,
    unblockerFetch: opts.unblockerFetch,
  });

  // Locally stored, sanitized small uploads (optimized .glb models & thumbnails)
  app.get('/uploads/small/:folder/:file', async (req, reply) => {
    const { folder, file } = req.params as { folder: string; file: string };
    if (
      !['models', 'thumbs'].includes(folder) ||
      !file ||
      file === '.' ||
      file === '..' ||
      file.includes('..') ||
      !/^[a-zA-Z0-9._-]+$/.test(file)
    ) {
      return reply.code(400).send({ error: 'Invalid upload asset path' });
    }
    const baseDir = path.resolve(folder === 'models' ? uploadPaths.modelsDir : uploadPaths.thumbsDir);
    const fullPath = path.resolve(baseDir, file);
    if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const ext = path.extname(file).toLowerCase();
    const mime =
      ext === '.glb' ? 'model/gltf-binary' :
      ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
      ext === '.png' ? 'image/png' :
      ext === '.webp' ? 'image/webp' : 'application/octet-stream';
    reply.header('Content-Type', mime);
    reply.header('Cache-Control', 'public, max-age=86400');
    return reply.send(fs.createReadStream(fullPath));
  });

  // Phase 1C: Drone build-progress timeline & admin uploads
  registerDroneRoutes(app, db, uploadsRoot);

  // Phase 2: Super-admin Gaussian Splatting streaming uploads (.spz/.splat)
  registerSplatRoutes(app, db, path.dirname(dbPath));

  // Wave 5: Saved Camera Bookmarks & Guided Tour deep links
  registerBookmarkRoutes(app, db);

  // Editable sockets, switches and outdoor taps per house (seeded from Plan Electrique)
  registerFixtureRoutes(app, db, rootDir);

  // Read-only site assets (3D GLB models, drone base maps, 2D plan overlays)
  const protectedRoot = path.resolve(rootDir, 'protected-assets');
  const assetHashMemo = new Map<string, string>();
  app.get('/protected/:folder/:file', async (req, reply) => {
    const { folder, file } = req.params as { folder: string; file: string };
    if (
      !['models', 'drone', 'overlays'].includes(folder) ||
      !file ||
      file === '.' ||
      file === '..' ||
      file.includes('..') ||
      !/^[a-zA-Z0-9._-]+$/.test(file)
    ) {
      return reply.code(400).send({ error: 'Invalid asset path' });
    }
    const baseDir = path.resolve(protectedRoot, folder);
    const fullPath = path.resolve(baseDir, file);
    if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const ext = path.extname(file).toLowerCase();
    const mime =
      ext === '.glb' ? 'model/gltf-binary' :
      ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
      ext === '.png' ? 'image/png' : 'application/octet-stream';
    // Strong ETag from file content (memoised per path+mtime+size), so a
    // changed asset is always detected on revalidation.
    const st = fs.statSync(fullPath);
    const memoKey = `${fullPath}:${st.mtimeMs}:${st.size}`;
    let hash = assetHashMemo.get(memoKey);
    if (!hash) {
      hash = crypto.createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex').slice(0, 12);
      assetHashMemo.set(memoKey, hash);
    }
    const etag = `"${hash}"`;
    const q = (req.query ?? {}) as { v?: string };
    reply.header('ETag', etag);
    reply.header(
      'Cache-Control',
      q.v === hash ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate'
    );
    const inm = req.headers['if-none-match'];
    if (inm && inm.split(',').map((t) => t.trim().replace(/^W\//, '')).includes(etag)) {
      return reply.code(304).send();
    }
    reply.header('Content-Type', mime);
    return reply.send(fs.createReadStream(fullPath));
  });

  // Serve built Vite SPA in production
  const clientDist = path.join(rootDir, 'dist/client');
  if (fs.existsSync(clientDist)) {
    await app.register(fastifyStatic, {
      root: clientDist,
      prefix: '/',
      wildcard: false,
      // The shop button opens this page as a popup from a shop (ikea.com…) and needs `window.opener`.
      // Caddy's default COOP `same-origin` cuts that link, so the popup can never answer the shop page.
      // Caddy only sets COOP when the app doesn't (`header ?`), so this value wins for this one page.
      setHeaders: (res, filePath) => {
        if (path.basename(filePath) === 'import-bridge.html') {
          res.header('Cross-Origin-Opener-Policy', 'unsafe-none');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      // /assets/ too: a missing hashed chunk (old tab after a deploy) must 404, not get index.html
      // back as "JavaScript" — the client then reloads cleanly instead of crashing to a white page.
      if (
        req.url.startsWith('/api/') ||
        req.url.startsWith('/protected/') ||
        req.url.startsWith('/uploads/') ||
        req.url.startsWith('/assets/')
      ) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    db.close();
  });

  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const app = await buildApp();
  await app.listen({ port, host });
  console.log(`LaPoterie server listening on http://${host}:${port}`);
}
