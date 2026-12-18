import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { parseAltEmails, type UserRow } from './db.js';

export const SESSION_COOKIE = 'lp_session';
const SESSION_TTL_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

// Precomputed dummy scrypt hash so failed logins for unknown users take constant time
const DUMMY_PASSWORD_HASH = hashPassword('dummy-timing-equalization-value');

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function verifyPasswordDummy(password: string): void {
  verifyPassword(password, DUMMY_PASSWORD_HASH);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function pruneExpiredSessions(db: DatabaseSync): void {
  db.prepare("DELETE FROM sessions WHERE datetime(expires_at) <= datetime('now')").run();
}

export function createSession(db: DatabaseSync, userId: number): { token: string; expiresAt: Date } {
  pruneExpiredSessions(db);
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  db.prepare('INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(
    userId,
    hashToken(token),
    expiresAt.toISOString()
  );
  return { token, expiresAt };
}

export function getUserBySession(db: DatabaseSync, token: string | undefined): UserRow | null {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.*
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')
  `).get(hashToken(token)) as UserRow | undefined;
  return row ?? null;
}

export function deleteSession(db: DatabaseSync, token: string | undefined): void {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export const SUPER_ADMIN_USERNAME = 'menno';
/** Optional second super-admin match by email. Set SUPER_ADMIN_EMAIL in the server env; never hard-code it. */
export const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL ?? '').toLowerCase().trim();

export function isSuperAdmin(
  user: Pick<UserRow, 'is_admin' | 'username' | 'email'> | null | undefined
): boolean {
  if (!user || !user.is_admin) return false;
  const uname = user.username.toLowerCase().trim();
  const email = user.email.toLowerCase().trim();
  return uname === SUPER_ADMIN_USERNAME || (SUPER_ADMIN_EMAIL !== '' && email === SUPER_ADMIN_EMAIL);
}

/**
 * May this user change things that belong to house `homeId`? Own house always; the super admin
 * (Menno) may edit any house, to support family members (Menno, 16/12).
 */
export function canEditHome(
  user: Pick<UserRow, 'home_id' | 'is_admin' | 'username' | 'email'>,
  homeId: number | null | undefined
): boolean {
  if (homeId == null) return false;
  return user.home_id === homeId || isSuperAdmin(user);
}

export function sanitizeUser(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    altEmails: parseAltEmails(u.alt_emails),
    displayName: u.display_name,
    homeId: u.home_id,
    isAdmin: Boolean(u.is_admin),
    isSuperAdmin: isSuperAdmin(u),
    eyeHeightM: u.eye_height_m,
    walkSpeedMps: u.walk_speed_mps,
    mustChangePassword: Boolean(u.must_change_password),
  };
}
