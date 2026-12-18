import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import {
  findUserByEmail,
  isEmailTaken,
  parseAltEmails,
  type EmailTokenRow,
  type SplatCaptureRow,
  type UserRow,
} from '../db.js';
import {
  SESSION_COOKIE,
  createSession,
  hashPassword,
  hashToken,
  isSuperAdmin,
  sanitizeUser,
  verifyPassword,
} from '../auth.js';
import { getEffectiveAiSettings, maskSecret } from '../lib/settings.js';
import {
  buildMagicLoginEmail,
  buildPasswordResetEmail,
  buildTestEmail,
  getTemConfig,
  getTemStatusView,
  sendTemEmail,
  type TemEmailSender,
} from '../lib/email-tem.js';

const OAUTH_STATE_COOKIE = 'lp_oauth_state';
const EMAIL_TOKEN_TTL_MS = 15 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RegisterAccountRoutesOptions {
  dbPath: string;
  uploadsRoot: string;
  isProd: boolean;
  oauthFetch?: typeof fetch;
  emailSender?: TemEmailSender;
}

interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
  exp: number;
}

function getGoogleOAuthConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
  };
}

function getOAuthStateSecret(): string {
  const base =
    process.env.OAUTH_STATE_SECRET?.trim() ||
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    'lapoterie-dev-oauth-state-secret';
  return crypto.createHash('sha256').update(`lp-oauth-state:${base}`).digest('hex');
}

function signOAuthState(payload: OAuthStatePayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getOAuthStateSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyOAuthState(cookieValue: string | undefined): OAuthStatePayload | null {
  if (!cookieValue) return null;
  const parts = cookieValue.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getOAuthStateSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as OAuthStatePayload;
    if (
      typeof parsed.state !== 'string' ||
      typeof parsed.codeVerifier !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function getPublicOrigin(req: FastifyRequest): string {
  const configured = process.env.PUBLIC_ORIGIN?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwardedProto || (req.protocol === 'https' ? 'https' : 'http');
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date, isProd: boolean): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    path: '/',
    expires: expiresAt,
  });
}

function requireAuth(req: FastifyRequest, reply: FastifyReply): UserRow | null {
  if (!req.user) {
    reply.code(401).send({ error: 'Sign in required' });
    return null;
  }
  return req.user;
}

function requireSuperAdmin(req: FastifyRequest, reply: FastifyReply): UserRow | null {
  const user = requireAuth(req, reply);
  if (!user) return null;
  if (!isSuperAdmin(user)) {
    reply.code(403).send({ error: 'Super admin only' });
    return null;
  }
  return user;
}

function getDirStats(dirPath: string): { bytes: number; files: number } {
  if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0 };
  let bytes = 0;
  let files = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files += 1;
        } catch {
          // ignore race-deleted files
        }
      }
    }
  }
  return { bytes, files };
}

function getFileSize(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function countActiveSessions(db: DatabaseSync, userId: number): number {
  const row = db
    .prepare("SELECT COUNT(*) as c FROM sessions WHERE user_id = ? AND datetime(expires_at) > datetime('now')")
    .get(userId) as { c: number };
  return row.c;
}

function createEmailToken(
  db: DatabaseSync,
  userId: number,
  purpose: 'magic_login' | 'password_reset'
): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + EMAIL_TOKEN_TTL_MS)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
  db.prepare(
    'INSERT INTO email_tokens (user_id, token_hash, purpose, expires_at) VALUES (?, ?, ?, ?)'
  ).run(userId, hashToken(rawToken), purpose, expiresAt);
  return rawToken;
}

function consumeEmailToken(
  db: DatabaseSync,
  rawToken: string,
  purpose: 'magic_login' | 'password_reset'
): EmailTokenRow | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  const tokenHash = hashToken(trimmed);
  const row = db
    .prepare(
      `SELECT * FROM email_tokens
       WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND datetime(expires_at) > datetime('now')`
    )
    .get(tokenHash, purpose) as unknown as EmailTokenRow | undefined;
  if (!row) return null;

  const res = db
    .prepare("UPDATE email_tokens SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL")
    .run(row.id);
  if (res.changes !== 1) return null;
  return row;
}

export function registerAccountRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  opts: RegisterAccountRoutesOptions
): void {
  const oauthFetch = opts.oauthFetch ?? fetch;
  const sendEmail: TemEmailSender = opts.emailSender ?? ((params) => sendTemEmail(params));

  // ---------------------------------------------------------------------------
  // 1. Auth provider discovery
  // ---------------------------------------------------------------------------
  app.get('/api/auth/providers', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return {
      google: { enabled: getGoogleOAuthConfig().configured },
      email: { enabled: getTemConfig().configured },
    };
  });

  // ---------------------------------------------------------------------------
  // 2. Standard signed-in user account endpoints
  // ---------------------------------------------------------------------------
  app.get('/api/account', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    reply.header('Cache-Control', 'no-store');
    return {
      user: sanitizeUser(user),
      googleLinked: Boolean(user.google_sub && user.google_sub.trim()),
      hasPassword: Boolean(user.password_hash && user.password_hash.trim()),
      activeSessionCount: countActiveSessions(db, user.id),
    };
  });

  app.patch('/api/account/profile', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    const body = (req.body ?? {}) as {
      displayName?: string;
      email?: string;
      eyeHeightM?: number;
      walkSpeedMps?: number;
    };

    let displayName = user.display_name;
    if (body.displayName !== undefined) {
      const trimmed = String(body.displayName).trim();
      if (!trimmed || trimmed.length > 40) {
        return reply.code(400).send({ error: 'Display name must be between 1 and 40 characters' });
      }
      displayName = trimmed;
    }

    let email = user.email;
    if (body.email !== undefined) {
      const normalized = String(body.email).trim().toLowerCase();
      if (!EMAIL_REGEX.test(normalized)) {
        return reply.code(400).send({ error: 'Please enter a valid email address' });
      }
      if (normalized !== user.email.toLowerCase()) {
        if (isEmailTaken(db, normalized, user.id)) {
          return reply.code(409).send({ error: 'An account with this email already exists' });
        }
      }
      email = normalized;
    }

    const eyeHeight =
      typeof body.eyeHeightM === 'number' && Number.isFinite(body.eyeHeightM)
        ? Math.max(1.2, Math.min(2.1, body.eyeHeightM))
        : user.eye_height_m;

    const walkSpeed =
      typeof body.walkSpeedMps === 'number' && Number.isFinite(body.walkSpeedMps)
        ? Math.max(0.4, Math.min(10.0, body.walkSpeedMps))
        : user.walk_speed_mps;

    db.prepare(
      'UPDATE users SET display_name = ?, email = ?, eye_height_m = ?, walk_speed_mps = ? WHERE id = ?'
    ).run(displayName, email, eyeHeight, walkSpeed, user.id);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
    return { user: sanitizeUser(updated) };
  });

  // Rate-limited: it checks the current password, so an open session (a shared laptop) must not
  // become an unlimited password-guessing oracle.
  app.post(
    '/api/account/change-password',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const user = requireAuth(req, reply);
      if (!user) return;

      const body = (req.body ?? {}) as { currentPassword?: string; newPassword?: string };
      const currentPassword = String(body.currentPassword ?? '');
      const newPassword = String(body.newPassword ?? '');

      if (newPassword.length < 8 || newPassword.length > 200) {
        return reply.code(400).send({ error: 'New password must be at least 8 characters' });
      }

      if (user.password_hash && user.password_hash.trim()) {
        if (!currentPassword || !verifyPassword(currentPassword, user.password_hash)) {
          return reply.code(400).send({ error: 'Current password is incorrect' });
        }
        if (user.must_change_password && verifyPassword(newPassword, user.password_hash)) {
          return reply.code(400).send({ error: 'Please choose a new password that is different from the old one' });
        }
      }

      db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
        hashPassword(newPassword),
        user.id
      );

      const currentToken = req.cookies?.[SESSION_COOKIE];
      let revokedSessions = 0;
      if (currentToken) {
        const res = db
          .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
          .run(user.id, hashToken(currentToken));
        revokedSessions = Number(res.changes);
      }

      return { ok: true, revokedSessions };
    }
  );

  app.post('/api/account/sign-out-other-devices', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    const currentToken = req.cookies?.[SESSION_COOKIE];
    let revokedSessions = 0;
    if (currentToken) {
      const res = db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .run(user.id, hashToken(currentToken));
      revokedSessions = Number(res.changes);
    }

    return {
      ok: true,
      revokedSessions,
      activeSessionCount: countActiveSessions(db, user.id),
    };
  });

  app.post('/api/account/unlink-google', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    if (!user.password_hash || !user.password_hash.trim()) {
      return reply
        .code(400)
        .send({ error: 'Set a password before unlinking Google so you do not lose access to your account.' });
    }

    db.prepare("UPDATE users SET google_sub = '' WHERE id = ?").run(user.id);
    return { ok: true, googleLinked: false };
  });

  // ---------------------------------------------------------------------------
  // 3. Super Admin endpoints (strictly Menno / is_admin === 1)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/users', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    reply.header('Cache-Control', 'no-store');

    const rows = db
      .prepare('SELECT * FROM users ORDER BY home_id, is_core DESC, id ASC')
      .all() as unknown as UserRow[];

    const sessionCounts = new Map<number, number>();
    const countRows = db
      .prepare(
        "SELECT user_id, COUNT(*) as c FROM sessions WHERE datetime(expires_at) > datetime('now') GROUP BY user_id"
      )
      .all() as Array<{ user_id: number; c: number }>;
    for (const r of countRows) {
      sessionCounts.set(r.user_id, r.c);
    }

    return {
      users: rows.map((u) => ({
        ...sanitizeUser(u),
        isCore: Boolean(u.is_core),
        googleLinked: Boolean(u.google_sub && u.google_sub.trim()),
        activeSessionCount: sessionCounts.get(u.id) ?? 0,
        lastSeenAt: u.last_seen_at && u.last_seen_at.trim() ? u.last_seen_at : null,
      })),
    };
  });

  app.post('/api/admin/users', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;

    const body = (req.body ?? {}) as {
      displayName?: string;
      email?: string;
      password?: string;
      homeId?: number;
    };

    const displayName = String(body.displayName ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const homeId = Number(body.homeId);

    if (homeId !== 9 && homeId !== 11) {
      return reply.code(400).send({ error: 'House must be 9 or 11' });
    }
    if (!displayName || displayName.length > 40) {
      return reply.code(400).send({ error: 'Display name is required (max 40 chars)' });
    }
    if (!EMAIL_REGEX.test(email)) {
      return reply.code(400).send({ error: 'Valid email address is required' });
    }
    if (password.length < 8) {
      return reply.code(400).send({ error: 'Password must be at least 8 characters' });
    }

    if (isEmailTaken(db, email)) {
      return reply.code(409).send({ error: 'An account with this email already exists' });
    }

    const baseUsername = email.split('@')[0].replace(/[^a-z0-9_-]/g, '') || 'editor';
    const username = `${baseUsername}-${crypto.randomBytes(2).toString('hex')}`;
    const res = db
      .prepare(
        `INSERT INTO users (username, email, display_name, password_hash, home_id, is_admin, is_core, must_change_password)
         VALUES (?, ?, ?, ?, ?, 0, 0, 1)`
      )
      .run(username, email, displayName, hashPassword(password), homeId);

    const created = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(res.lastInsertRowid) as unknown as UserRow;

    return reply.code(201).send({
      user: {
        ...sanitizeUser(created),
        isCore: false,
        googleLinked: false,
        activeSessionCount: 0,
        lastSeenAt: null,
      },
    });
  });

  app.patch('/api/admin/users/:id/emails', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    const { id } = req.params as { id: string };
    const targetId = Number(id);
    if (!Number.isInteger(targetId)) {
      return reply.code(400).send({ error: 'Invalid user id' });
    }

    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as unknown as UserRow | undefined;
    if (!target) {
      return reply.code(404).send({ error: 'User not found' });
    }

    const body = (req.body ?? {}) as { email?: string; altEmails?: string[] | string };

    let nextPrimary = target.email.trim().toLowerCase();
    if (body.email !== undefined) {
      const normalized = String(body.email).trim().toLowerCase();
      if (!EMAIL_REGEX.test(normalized)) {
        return reply.code(400).send({ error: 'Please enter a valid primary email address' });
      }
      if (isEmailTaken(db, normalized, target.id)) {
        return reply.code(409).send({ error: 'An account with this email already exists' });
      }
      nextPrimary = normalized;
    }

    let nextAlts = parseAltEmails(target.alt_emails);
    if (body.altEmails !== undefined) {
      const rawList = Array.isArray(body.altEmails)
        ? body.altEmails.join(',')
        : String(body.altEmails);
      const parsed = parseAltEmails(rawList);
      if (parsed.length > 10) {
        return reply.code(400).send({ error: 'At most 10 secondary emails are allowed per account' });
      }
      for (const addr of parsed) {
        if (!EMAIL_REGEX.test(addr)) {
          return reply.code(400).send({ error: `Invalid secondary email address: ${addr}` });
        }
        if (isEmailTaken(db, addr, target.id)) {
          return reply.code(409).send({ error: `Email already belongs to another account: ${addr}` });
        }
      }
      nextAlts = parsed;
    }

    // Never duplicate the primary email inside alt_emails
    const cleanedAlts = nextAlts.filter((addr) => addr !== nextPrimary);
    db.prepare('UPDATE users SET email = ?, alt_emails = ? WHERE id = ?').run(
      nextPrimary,
      cleanedAlts.join(','),
      target.id
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id) as unknown as UserRow;
    return {
      user: {
        ...sanitizeUser(updated),
        isCore: Boolean(updated.is_core),
        googleLinked: Boolean(updated.google_sub && updated.google_sub.trim()),
        activeSessionCount: countActiveSessions(db, updated.id),
        lastSeenAt: updated.last_seen_at && updated.last_seen_at.trim() ? updated.last_seen_at : null,
      },
    };
  });

  app.delete('/api/admin/users/:id', async (req, reply) => {
    const admin = requireSuperAdmin(req, reply);
    if (!admin) return;

    const targetId = Number((req.params as { id: string }).id);
    if (!Number.isInteger(targetId)) {
      return reply.code(400).send({ error: 'Invalid user ID' });
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as unknown as UserRow | undefined;
    if (!target) return reply.code(404).send({ error: 'User not found' });
    if (target.id === admin.id) {
      return reply.code(400).send({ error: 'Cannot delete your own account' });
    }
    if (target.is_core) {
      return reply.code(400).send({ error: 'Core family accounts cannot be deleted' });
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    return { ok: true };
  });

  app.post('/api/admin/users/:id/revoke-sessions', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;

    const targetId = Number((req.params as { id: string }).id);
    if (!Number.isInteger(targetId)) {
      return reply.code(400).send({ error: 'Invalid user ID' });
    }
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId) as { id: number } | undefined;
    if (!target) return reply.code(404).send({ error: 'User not found' });

    const res = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    return { ok: true, revokedSessions: Number(res.changes) };
  });

  app.get('/api/admin/integrations', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    reply.header('Cache-Control', 'no-store');

    const googleCfg = getGoogleOAuthConfig();
    const temView = getTemStatusView();
    return {
      googleOAuth: {
        configured: googleCfg.configured,
        clientIdMasked: googleCfg.clientId ? maskSecret(googleCfg.clientId) : '',
        clientSecretMasked: googleCfg.clientSecret ? maskSecret(googleCfg.clientSecret) : '',
        callbackPath: '/api/auth/callback/google',
      },
      scalewayTem: temView,
    };
  });

  app.post('/api/admin/test-email', async (req, reply) => {
    const admin = requireSuperAdmin(req, reply);
    if (!admin) return;

    if (!getTemConfig().configured) {
      return reply.code(400).send({ error: 'Scaleway TEM is not configured on this server.' });
    }

    const body = (req.body ?? {}) as { toEmail?: string };
    const toEmail = String(body.toEmail ?? admin.email).trim().toLowerCase();
    if (!EMAIL_REGEX.test(toEmail)) {
      return reply.code(400).send({ error: 'Please provide a valid recipient email address' });
    }

    try {
      const tpl = buildTestEmail(admin.display_name);
      const result = await sendEmail({
        toEmail,
        toName: admin.display_name,
        ...tpl,
      });
      return { ok: true, toEmail, messageId: result.messageId };
    } catch (err) {
      return reply.code(502).send({
        error: err instanceof Error ? err.message : 'Failed to send test email',
      });
    }
  });

  app.get('/api/admin/system-health', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    reply.header('Cache-Control', 'no-store');

    const dbMainBytes = getFileSize(opts.dbPath);
    const dbWalBytes = getFileSize(`${opts.dbPath}-wal`);
    const smallDir = path.join(opts.uploadsRoot, 'small');
    const splatsDir = path.join(opts.uploadsRoot, 'splats');
    const smallStats = getDirStats(smallDir);
    const splatsStats = getDirStats(splatsDir);

    const aiSettings = getEffectiveAiSettings(db);
    const usedRow = db
      .prepare(
        "SELECT COUNT(*) as c FROM ai_3d_jobs WHERE counted_toward_quota = 1 AND date(created_at) = date('now')"
      )
      .get() as { c: number };
    const usedToday = usedRow.c;
    const dailyCap = aiSettings.ai3dDailyCap;

    const recentJobs = db
      .prepare(
        `SELECT j.id, j.home_id, j.provider, j.status, j.model_url, j.error,
                j.counted_toward_quota, j.created_at, j.updated_at,
                COALESCE(u.display_name, 'Unknown') as user_name
         FROM ai_3d_jobs j
         LEFT JOIN users u ON u.id = j.user_id
         ORDER BY j.created_at DESC
         LIMIT 15`
      )
      .all() as Array<{
      id: string;
      home_id: number;
      provider: string;
      status: string;
      model_url: string;
      error: string;
      counted_toward_quota: number;
      created_at: string;
      updated_at: string;
      user_name: string;
    }>;

    const activeSessions = (
      db.prepare("SELECT COUNT(*) as c FROM sessions WHERE datetime(expires_at) > datetime('now')").get() as {
        c: number;
      }
    ).c;
    const expiredSessions = (
      db.prepare("SELECT COUNT(*) as c FROM sessions WHERE datetime(expires_at) <= datetime('now')").get() as {
        c: number;
      }
    ).c;
    const importCacheEntries = (
      db.prepare('SELECT COUNT(*) as c FROM import_cache').get() as { c: number }
    ).c;
    const emailTokens = (
      db.prepare('SELECT COUNT(*) as c FROM email_tokens').get() as { c: number }
    ).c;

    return {
      dbSizeBytes: dbMainBytes + dbWalBytes,
      dbMainBytes,
      dbWalBytes,
      diskUsage: {
        smallBytes: smallStats.bytes,
        smallFileCount: smallStats.files,
        splatsBytes: splatsStats.bytes,
        splatsFileCount: splatsStats.files,
      },
      ai3dQuota: {
        usedToday,
        dailyCap,
        remainingToday: Math.max(0, dailyCap - usedToday),
      },
      recentJobs: recentJobs.map((j) => ({
        id: j.id,
        homeId: j.home_id,
        provider: j.provider,
        status: j.status,
        modelUrl: j.model_url,
        error: j.error,
        countedTowardQuota: Boolean(j.counted_toward_quota),
        userName: j.user_name,
        createdAt: j.created_at,
        updatedAt: j.updated_at,
      })),
      counts: {
        activeSessions,
        expiredSessions,
        importCacheEntries,
        emailTokens,
      },
    };
  });

  app.post('/api/admin/maintenance/cleanup', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    const body = (req.body ?? {}) as { clearImportCache?: boolean };

    const sessRes = db
      .prepare("DELETE FROM sessions WHERE datetime(expires_at) <= datetime('now')")
      .run();
    const tokRes = db
      .prepare("DELETE FROM email_tokens WHERE datetime(expires_at) <= datetime('now') OR used_at IS NOT NULL")
      .run();

    let clearedImportCache = 0;
    if (body.clearImportCache !== false) {
      const cacheRes = db.prepare('DELETE FROM import_cache').run();
      clearedImportCache = Number(cacheRes.changes);
    }

    return {
      ok: true,
      clearedExpiredSessions: Number(sessRes.changes),
      clearedEmailTokens: Number(tokRes.changes),
      clearedImportCache,
    };
  });

  // ---------------------------------------------------------------------------
  // 4. Google OAuth 2.0 (Priority 1 — Authorization Code + PKCE + Strict Whitelist)
  // ---------------------------------------------------------------------------
  app.get('/api/auth/google', async (req, reply) => {
    const cfg = getGoogleOAuthConfig();
    if (!cfg.configured) {
      return reply.code(503).send({ error: 'Google sign-in is not configured on this server.' });
    }

    const state = crypto.randomBytes(24).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    const signedCookie = signOAuthState({
      state,
      codeVerifier,
      exp: Date.now() + OAUTH_STATE_TTL_MS,
    });

    reply.setCookie(OAUTH_STATE_COOKIE, signedCookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: opts.isProd,
      path: '/',
      maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1000),
    });

    const redirectUri = `${getPublicOrigin(req)}/api/auth/callback/google`;
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', cfg.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('prompt', 'select_account');

    return reply.redirect(authUrl.toString());
  });

  app.get('/api/auth/callback/google', async (req, reply) => {
    reply.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });

    const cfg = getGoogleOAuthConfig();
    if (!cfg.configured) {
      return reply.redirect('/?auth_error=google_disabled');
    }

    const query = (req.query ?? {}) as { code?: string; state?: string; error?: string };
    if (query.error) {
      return reply.redirect('/?auth_error=google_cancelled');
    }

    const parsedState = verifyOAuthState(req.cookies?.[OAUTH_STATE_COOKIE]);
    if (!parsedState || !query.code || !query.state || query.state !== parsedState.state) {
      return reply.redirect('/?auth_error=google_state_invalid');
    }

    const redirectUri = `${getPublicOrigin(req)}/api/auth/callback/google`;
    const tokenBody = new URLSearchParams({
      code: query.code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: parsedState.codeVerifier,
    });

    let accessToken = '';
    try {
      const tokenRes = await oauthFetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });
      if (!tokenRes.ok) {
        return reply.redirect('/?auth_error=google_token_failed');
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      accessToken = String(tokenJson.access_token || '');
      if (!accessToken) {
        return reply.redirect('/?auth_error=google_token_failed');
      }
    } catch {
      return reply.redirect('/?auth_error=google_token_failed');
    }

    let userInfo: { sub?: string; email?: string; email_verified?: boolean };
    try {
      const infoRes = await oauthFetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!infoRes.ok) {
        return reply.redirect('/?auth_error=google_userinfo_failed');
      }
      userInfo = (await infoRes.json()) as { sub?: string; email?: string; email_verified?: boolean };
    } catch {
      return reply.redirect('/?auth_error=google_userinfo_failed');
    }

    const googleSub = String(userInfo.sub ?? '').trim();
    const googleEmail = String(userInfo.email ?? '').trim().toLowerCase();
    if (!googleSub || !googleEmail || userInfo.email_verified !== true) {
      return reply.redirect('/?auth_error=google_email_unverified');
    }

    // Strict Whitelist Rule: match ONLY against existing users; NEVER auto-create accounts
    let matched = db
      .prepare('SELECT * FROM users WHERE google_sub = ?')
      .get(googleSub) as unknown as UserRow | undefined;

    if (!matched) {
      matched = findUserByEmail(db, googleEmail);
    }

    if (!matched) {
      return reply.redirect('/?auth_error=google_not_whitelisted');
    }

    if (matched.google_sub && matched.google_sub.trim() && matched.google_sub !== googleSub) {
      return reply.redirect('/?auth_error=google_account_mismatch');
    }

    if (matched.must_change_password) {
      // Verified Google OAuth replaces any unused temporary/seeded password; password login stays optional.
      db.prepare(
        "UPDATE users SET google_sub = ?, password_hash = '', must_change_password = 0, last_seen_at = datetime('now') WHERE id = ?"
      ).run(googleSub, matched.id);
    } else {
      db.prepare("UPDATE users SET google_sub = ?, last_seen_at = datetime('now') WHERE id = ?").run(
        googleSub,
        matched.id
      );
    }

    const { token, expiresAt } = createSession(db, matched.id);
    setSessionCookie(reply, token, expiresAt, opts.isProd);
    return reply.redirect('/');
  });

  // ---------------------------------------------------------------------------
  // 5. Scaleway TEM Magic-Link & Password-Reset (Priority 2)
  // ---------------------------------------------------------------------------
  app.post(
    '/api/auth/magic-link',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      if (!getTemConfig().configured) {
        return reply.code(503).send({ error: 'Email sign-in is not configured on this server.' });
      }

      const body = (req.body ?? {}) as { email?: string };
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!EMAIL_REGEX.test(email)) {
        return reply.code(400).send({ error: 'Please enter a valid email address' });
      }

      const user = findUserByEmail(db, email);

      if (user) {
        const rawToken = createEmailToken(db, user.id, 'magic_login');
        const magicUrl = `${getPublicOrigin(req)}/api/auth/magic-login?token=${encodeURIComponent(rawToken)}`;
        const tpl = buildMagicLoginEmail(user.display_name, magicUrl);
        try {
          await sendEmail({ toEmail: email, toName: user.display_name, ...tpl });
        } catch (err) {
          req.log.error({ err }, 'Failed to send magic-link email via Scaleway TEM');
        }
      }

      // Generic 200 prevents email enumeration
      return { ok: true };
    }
  );

  app.get('/api/auth/magic-login', async (req, reply) => {
    const query = (req.query ?? {}) as { token?: string };
    const consumed = consumeEmailToken(db, String(query.token ?? ''), 'magic_login');
    if (!consumed) {
      return reply.redirect('/?auth_error=magic_link_invalid');
    }

    const user = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(consumed.user_id) as unknown as UserRow | undefined;
    if (!user) {
      return reply.redirect('/?auth_error=magic_link_invalid');
    }

    if (user.must_change_password) {
      db.prepare(
        "UPDATE users SET password_hash = '', must_change_password = 0, last_seen_at = datetime('now') WHERE id = ?"
      ).run(user.id);
    } else {
      db.prepare("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(user.id);
    }
    const { token, expiresAt } = createSession(db, user.id);
    setSessionCookie(reply, token, expiresAt, opts.isProd);
    return reply.redirect('/');
  });

  app.post(
    '/api/auth/forgot-password',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      if (!getTemConfig().configured) {
        return reply.code(503).send({ error: 'Password reset email is not configured on this server.' });
      }

      const body = (req.body ?? {}) as { email?: string };
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!EMAIL_REGEX.test(email)) {
        return reply.code(400).send({ error: 'Please enter a valid email address' });
      }

      const user = findUserByEmail(db, email);

      if (user) {
        const rawToken = createEmailToken(db, user.id, 'password_reset');
        const resetUrl = `${getPublicOrigin(req)}/?reset_token=${encodeURIComponent(rawToken)}`;
        const tpl = buildPasswordResetEmail(user.display_name, resetUrl);
        try {
          await sendEmail({ toEmail: email, toName: user.display_name, ...tpl });
        } catch (err) {
          req.log.error({ err }, 'Failed to send password-reset email via Scaleway TEM');
        }
      }

      // Generic 200 prevents email enumeration
      return { ok: true };
    }
  );

  app.post(
    '/api/auth/reset-password-token',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const body = (req.body ?? {}) as { token?: string; newPassword?: string };
      const rawToken = String(body.token ?? '').trim();
      const newPassword = String(body.newPassword ?? '');

      if (!rawToken) {
        return reply.code(400).send({ error: 'Reset token is required' });
      }
      if (newPassword.length < 8 || newPassword.length > 200) {
        return reply.code(400).send({ error: 'New password must be at least 8 characters' });
      }

      const consumed = consumeEmailToken(db, rawToken, 'password_reset');
      if (!consumed) {
        return reply.code(400).send({ error: 'This password reset link is invalid or has expired.' });
      }

      const user = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(consumed.user_id) as unknown as UserRow | undefined;
      if (!user) {
        return reply.code(400).send({ error: 'Account not found' });
      }

      db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, last_seen_at = datetime('now') WHERE id = ?").run(
        hashPassword(newPassword),
        user.id
      );
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);

      const { token, expiresAt } = createSession(db, user.id);
      setSessionCookie(reply, token, expiresAt, opts.isProd);

      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
      return { ok: true, user: sanitizeUser(updated) };
    }
  );

  // ---------------------------------------------------------------------------
  // 6. Gaussian Splatting Captures (.spz / .splat / .ply) — stored in /uploads/splats/
  // ---------------------------------------------------------------------------
  const splatsTmpDir = path.join(opts.uploadsRoot, '.tmp');
  const splatsDir = path.join(opts.uploadsRoot, 'splats');
  fs.mkdirSync(splatsTmpDir, { recursive: true });
  fs.mkdirSync(splatsDir, { recursive: true });

  const MAX_SPLAT_BYTES = 200 * 1024 * 1024; // 200 MB cap
  const ALLOWED_SPLAT_EXTS = new Set(['.spz', '.splat', '.ply']);

  const serializeSplat = (row: SplatCaptureRow) => ({
    id: row.id,
    date: row.captured_date,
    title: row.title,
    filename: row.filename,
    url: row.url,
    sizeBytes: row.size_bytes,
    transform: {
      posX: row.pos_x,
      posY: row.pos_y,
      posZ: row.pos_z,
      rotX: row.rot_x,
      rotY: row.rot_y,
      rotZ: row.rot_z,
      scale: row.scale,
    },
    createdAt: row.created_at,
  });

  // GET /api/splats and GET /api/splats/files/:filename are owned by server/routes/splats.ts

  app.post('/api/admin/splats', async (req, reply) => {
    const admin = requireSuperAdmin(req, reply);
    if (!admin) return;
    if (!req.isMultipart()) {
      return reply.code(400).send({ error: 'Multipart form-data required' });
    }

    let tmpPath: string | null = null;
    let destPath: string | null = null;
    let origExt = '';
    let fileTruncated = false;
    const fields: Record<string, string> = {};

    const safeUnlink = (p: string | null) => {
      if (!p) return;
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore missing file
      }
    };

    try {
      const parts = req.parts({
        limits: {
          fileSize: MAX_SPLAT_BYTES,
          files: 1,
          fields: 15,
        },
      });

      for await (const part of parts) {
        if (part.type === 'file') {
          if (tmpPath) {
            part.file.resume();
            continue;
          }
          origExt = path.extname(part.filename || '').toLowerCase();
          tmpPath = path.join(splatsTmpDir, `splat-${crypto.randomUUID()}.upload`);
          await pipeline(part.file, fs.createWriteStream(tmpPath));
          if (part.file.truncated) fileTruncated = true;
        } else {
          fields[part.fieldname] = String(part.value ?? '').trim();
        }
      }

      if (fileTruncated) {
        return reply.code(413).send({ error: 'Splat file too large (max 200 MB)' });
      }
      if (!tmpPath || !fs.existsSync(tmpPath)) {
        return reply.code(400).send({ error: 'Gaussian splat file (.spz, .splat, or .ply) is required' });
      }
      if (!ALLOWED_SPLAT_EXTS.has(origExt)) {
        return reply.code(400).send({ error: 'Only .spz, .splat, and .ply files are supported' });
      }

      const stat = fs.statSync(tmpPath);
      if (stat.size === 0) {
        return reply.code(400).send({ error: 'Uploaded file is empty' });
      }

      const capturedDate = (fields.date || fields.capturedDate || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(capturedDate)) {
        return reply.code(400).send({ error: 'Valid capture date (YYYY-MM-DD) is required' });
      }

      const title = (fields.title || '').trim();
      if (!title || title.length > 120) {
        return reply.code(400).send({ error: 'Title is required (max 120 characters)' });
      }

      const id = `splat-${capturedDate.slice(0, 7)}-${crypto.randomBytes(3).toString('hex')}`;
      const filename = `${id}${origExt}`;
      destPath = path.join(splatsDir, filename);
      fs.renameSync(tmpPath, destPath);
      tmpPath = null;

      const url = `/api/splats/files/${filename}`;
      db.prepare(
        `INSERT INTO splat_captures (id, captured_date, title, filename, url, size_bytes, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(id, capturedDate, title, filename, url, stat.size, admin.id);

      const created = db
        .prepare('SELECT * FROM splat_captures WHERE id = ?')
        .get(id) as unknown as SplatCaptureRow;
      destPath = null;
      return reply.code(201).send({ splat: serializeSplat(created) });
    } catch (err) {
      safeUnlink(destPath);
      const code = (err as { code?: string })?.code;
      if (code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({ error: 'Splat file too large (max 200 MB)' });
      }
      throw err;
    } finally {
      safeUnlink(tmpPath);
    }
  });

  app.delete('/api/admin/splats/:id', async (req, reply) => {
    if (!requireSuperAdmin(req, reply)) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare('SELECT * FROM splat_captures WHERE id = ?')
      .get(id) as unknown as SplatCaptureRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Splat capture not found' });
    }
    db.prepare('DELETE FROM splat_captures WHERE id = ?').run(id);
    if (existing.filename) {
      try {
        fs.unlinkSync(path.join(splatsDir, existing.filename));
      } catch {
        // ignore already deleted file
      }
    }
    return { ok: true, id };
  });
}
