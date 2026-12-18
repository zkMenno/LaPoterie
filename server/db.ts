import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth.js';

export interface UserRow {
  id: number;
  username: string;
  email: string;
  display_name: string;
  password_hash: string;
  home_id: number;
  is_admin: number;
  is_core: number;
  eye_height_m: number;
  walk_speed_mps: number;
  google_sub?: string;
  last_seen_at?: string;
  must_change_password?: number;
  alt_emails?: string;
}

/** Parse comma/whitespace-separated secondary email addresses into a deduplicated lowercase list. */
export function parseAltEmails(raw?: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const normalized = part.trim().toLowerCase();
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

/** Find a user by primary email or any whitelisted secondary email address. */
export function findUserByEmail(db: DatabaseSync, rawEmail: string): UserRow | undefined {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized) return undefined;

  const direct = db
    .prepare('SELECT * FROM users WHERE lower(email) = ?')
    .get(normalized) as unknown as UserRow | undefined;
  if (direct) return direct;

  const withAlts = db
    .prepare("SELECT * FROM users WHERE alt_emails != ''")
    .all() as unknown as UserRow[];
  return withAlts.find((u) => parseAltEmails(u.alt_emails).includes(normalized));
}

/** Check whether an email address is already claimed as primary or secondary by another user. */
export function isEmailTaken(db: DatabaseSync, rawEmail: string, excludeUserId?: number): boolean {
  const owner = findUserByEmail(db, rawEmail);
  return Boolean(owner && owner.id !== excludeUserId);
}

export interface EmailTokenRow {
  id: number;
  user_id: number;
  token_hash: string;
  purpose: 'magic_login' | 'password_reset';
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface CatalogItemRow {
  id: string;
  name: string;
  category: string;
  store: string;
  mount_type: 'floor' | 'wall' | 'ceiling';
  ceiling_mount: 'flush' | 'pendant';
  default_drop_cm: number;
  width_cm: number;
  depth_cm: number;
  height_cm: number;
  price_eur: number;
  color: string;
  shape: string;
  is_planar: number;
  image_url: string;
  product_url: string;
  model_url: string;
  model_rotation_y: number;
  source_key: string;
  is_starter: number;
  created_by: number | null;
  created_at: string;
}

export interface PlacedItemRow {
  id: number;
  home_id: number;
  catalog_item_id: string | null;
  name: string;
  category: string;
  store: string;
  mount_type: 'floor' | 'wall' | 'ceiling';
  ceiling_mount: 'flush' | 'pendant';
  drop_cm: number;
  room_id: string;
  room_name: string;
  x: number;
  y: number;
  z: number;
  rotation_y: number;
  width_cm: number;
  depth_cm: number;
  height_cm: number;
  color: string;
  shape: string;
  is_planar: number;
  image_url: string;
  product_url: string;
  model_url: string;
  model_rotation_y: number;
  price_eur: number;
  status: 'Idea' | 'Approved' | 'Ordered' | 'Delivered';
  notes: string;
  is_locked: number;
  /** 1 = mirrored left–right along the item's own width axis (e.g. an L-sofa with the chaise on the other side). */
  mirrored: number;
  placed_by_id: number | null;
  placed_by_name: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface DroneCaptureRow {
  id: string;
  captured_date: string;
  label: string;
  url: string;
  filename: string;
  align_x: number;
  align_z: number;
  align_width_m: number;
  align_height_m: number;
  align_rotation_deg: number;
  is_seeded: number;
  uploaded_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface SplatCaptureRow {
  id: string;
  captured_date: string;
  label: string;
  title: string;
  file_path: string;
  filename: string;
  file_format: 'spz' | 'splat' | 'ply';
  url: string;
  align_json: string;
  file_size_bytes: number;
  size_bytes: number;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  rot_x: number;
  rot_y: number;
  rot_z: number;
  scale: number;
  uploaded_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface Ai3dJobRow {
  id: string;
  user_id: number | null;
  home_id: number;
  provider: string;
  provider_task_id: string;
  cache_key: string;
  status: 'queued' | 'processing' | 'succeeded' | 'failed';
  model_url: string;
  error: string;
  counted_toward_quota: number;
  created_at: string;
  updated_at: string;
}

export interface ImportCacheRow {
  cache_key: string;
  kind: string;
  payload_json: string;
  model_url: string;
  image_url: string;
  created_at: string;
}

export interface DesignScenarioRow {
  id: number;
  home_id: number;
  name: string;
  description: string;
  items_json: string;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface CameraBookmarkRow {
  id: string;
  home_id: number | null;
  title: string;
  description: string;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  target_x: number;
  target_y: number;
  target_z: number;
  sun_month: number;
  sun_hour: number;
  mode: 'orbit' | 'walk' | 'plan2d';
  sort_order: number;
  is_default: number;
  created_by: number | null;
  created_at: string;
}

export interface RoomFinishRow {
  home_id: number;
  room_id: string;
  surface: 'floor' | 'walls' | 'accent_wall' | 'ceiling' | 'kitchen';
  finish_id: string;
  updated_by: number | null;
  updated_at: string;
}

export interface GardenItemRow {
  id: number;
  home_id: number;
  catalog_id: string;
  label: string;
  x: number;
  z: number;
  rotation_y: number;
  scale: number;
  planted_year_offset: number;
  notes: string;
  updated_by: number | null;
  updated_at: string;
}

/** Adds a column if missing. Returns true when the column was just added. */
function ensureColumn(db: DatabaseSync, table: string, column: string, ddl: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl};`);
    return true;
  }
  return false;
}

const dbRootDirs = new WeakMap<DatabaseSync, string>();

export function initDb(dbPath: string, rootDir = process.cwd()): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  dbRootDirs.set(db, rootDir);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      home_id INTEGER NOT NULL CHECK (home_id IN (9, 11)),
      is_admin INTEGER NOT NULL DEFAULT 0,
      is_core INTEGER NOT NULL DEFAULT 0,
      eye_height_m REAL NOT NULL DEFAULT 1.70,
      walk_speed_mps REAL NOT NULL DEFAULT 1.40,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);

    CREATE TABLE IF NOT EXISTS catalog_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      store TEXT NOT NULL DEFAULT '',
      mount_type TEXT NOT NULL CHECK (mount_type IN ('floor', 'wall', 'ceiling')),
      ceiling_mount TEXT NOT NULL DEFAULT 'flush' CHECK (ceiling_mount IN ('flush', 'pendant')),
      default_drop_cm REAL NOT NULL DEFAULT 0,
      width_cm REAL NOT NULL,
      depth_cm REAL NOT NULL,
      height_cm REAL NOT NULL,
      price_eur REAL NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT '#c8b8a6',
      shape TEXT NOT NULL DEFAULT 'box',
      is_planar INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      product_url TEXT NOT NULL DEFAULT '',
      model_url TEXT NOT NULL DEFAULT '',
      model_rotation_y REAL NOT NULL DEFAULT 0,
      source_key TEXT NOT NULL DEFAULT '',
      is_starter INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS placed_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      home_id INTEGER NOT NULL CHECK (home_id IN (9, 11)),
      catalog_item_id TEXT REFERENCES catalog_items(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Custom',
      store TEXT NOT NULL DEFAULT '',
      mount_type TEXT NOT NULL CHECK (mount_type IN ('floor', 'wall', 'ceiling')),
      ceiling_mount TEXT NOT NULL DEFAULT 'flush' CHECK (ceiling_mount IN ('flush', 'pendant')),
      drop_cm REAL NOT NULL DEFAULT 0,
      room_id TEXT NOT NULL DEFAULT '',
      room_name TEXT NOT NULL DEFAULT '',
      x REAL NOT NULL,
      y REAL NOT NULL,
      z REAL NOT NULL,
      rotation_y REAL NOT NULL DEFAULT 0,
      width_cm REAL NOT NULL,
      depth_cm REAL NOT NULL,
      height_cm REAL NOT NULL,
      color TEXT NOT NULL DEFAULT '#c8b8a6',
      shape TEXT NOT NULL DEFAULT 'box',
      is_planar INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      product_url TEXT NOT NULL DEFAULT '',
      model_url TEXT NOT NULL DEFAULT '',
      model_rotation_y REAL NOT NULL DEFAULT 0,
      price_eur REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Idea' CHECK (status IN ('Idea', 'Approved', 'Ordered', 'Delivered')),
      notes TEXT NOT NULL DEFAULT '',
      is_locked INTEGER NOT NULL DEFAULT 0,
      placed_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      placed_by_name TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_placed_items_home ON placed_items(home_id);

    CREATE TABLE IF NOT EXISTS drone_captures (
      id TEXT PRIMARY KEY,
      captured_date TEXT NOT NULL,
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      filename TEXT NOT NULL DEFAULT '',
      align_x REAL NOT NULL,
      align_z REAL NOT NULL,
      align_width_m REAL NOT NULL,
      align_height_m REAL NOT NULL,
      align_rotation_deg REAL NOT NULL,
      is_seeded INTEGER NOT NULL DEFAULT 0,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_drone_captures_date ON drone_captures(captured_date);

    CREATE TABLE IF NOT EXISTS ai_3d_jobs (
      id TEXT PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      home_id INTEGER NOT NULL CHECK (home_id IN (9, 11)),
      provider TEXT NOT NULL,
      provider_task_id TEXT NOT NULL DEFAULT '',
      cache_key TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'succeeded', 'failed')),
      model_url TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      counted_toward_quota INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_ai_3d_jobs_quota ON ai_3d_jobs(created_at, counted_toward_quota);
    CREATE INDEX IF NOT EXISTS idx_ai_3d_jobs_cache ON ai_3d_jobs(cache_key, status);

    CREATE TABLE IF NOT EXISTS import_cache (
      cache_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      model_url TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS email_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      purpose TEXT NOT NULL CHECK (purpose IN ('magic_login', 'password_reset')),
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_email_tokens_hash ON email_tokens(token_hash);
    CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id, purpose);

    CREATE TABLE IF NOT EXISTS splat_captures (
      id TEXT PRIMARY KEY,
      captured_date TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      file_path TEXT NOT NULL DEFAULT '',
      filename TEXT NOT NULL DEFAULT '',
      file_format TEXT NOT NULL DEFAULT 'spz' CHECK (file_format IN ('spz', 'splat', 'ply')),
      url TEXT NOT NULL DEFAULT '',
      align_json TEXT NOT NULL DEFAULT '{"position":[0,0,0],"rotationDeg":[0,0,0],"scale":[1,1,1]}',
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      pos_x REAL NOT NULL DEFAULT 0,
      pos_y REAL NOT NULL DEFAULT 0,
      pos_z REAL NOT NULL DEFAULT 0,
      rot_x REAL NOT NULL DEFAULT 0,
      rot_y REAL NOT NULL DEFAULT 0,
      rot_z REAL NOT NULL DEFAULT 0,
      scale REAL NOT NULL DEFAULT 1,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_splat_captures_date ON splat_captures(captured_date);

    CREATE TABLE IF NOT EXISTS design_scenarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      home_id INTEGER NOT NULL CHECK (home_id IN (9, 11)),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_design_scenarios_home ON design_scenarios(home_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS camera_bookmarks (
      id TEXT PRIMARY KEY,
      home_id INTEGER CHECK (home_id IS NULL OR home_id IN (9, 11)),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      pos_x REAL NOT NULL,
      pos_y REAL NOT NULL,
      pos_z REAL NOT NULL,
      target_x REAL NOT NULL,
      target_y REAL NOT NULL,
      target_z REAL NOT NULL,
      sun_month INTEGER NOT NULL DEFAULT 6,
      sun_hour REAL NOT NULL DEFAULT 14.0,
      mode TEXT NOT NULL DEFAULT 'orbit' CHECK (mode IN ('orbit', 'walk', 'plan2d')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_camera_bookmarks_sort ON camera_bookmarks(sort_order, created_at);

    CREATE TABLE IF NOT EXISTS room_finishes (
      home_id INTEGER NOT NULL CHECK (home_id IN (9, 11)),
      room_id TEXT NOT NULL,
      surface TEXT NOT NULL CHECK (surface IN ('floor', 'walls', 'accent_wall', 'ceiling', 'kitchen')),
      finish_id TEXT NOT NULL,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (home_id, room_id, surface)
    );

    CREATE TABLE IF NOT EXISTS garden_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      home_id INTEGER NOT NULL CHECK (home_id IN (9, 11)),
      catalog_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      x REAL NOT NULL,
      z REAL NOT NULL,
      rotation_y REAL NOT NULL DEFAULT 0,
      scale REAL NOT NULL DEFAULT 1,
      planted_year_offset REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_garden_items_home ON garden_items(home_id);

    -- Sockets, switches, RJ45, outdoor IP55 sockets and taps per house (house-local metres). One row per plate;
    -- plates added together (a double socket) share group_id and move as one. plan_key links a row to its
    -- Plan Electrique entry (data/site/house9-fixtures.json); '' = added by the family.
    CREATE TABLE IF NOT EXISTS wall_fixtures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      home_id INTEGER NOT NULL CHECK (home_id IN (9, 11)),
      group_id TEXT NOT NULL,
      gang_idx INTEGER NOT NULL DEFAULT 0,
      type TEXT NOT NULL CHECK (type IN ('socket', 'ext_socket', 'tap', 'switch', 'rj45', 'shutter')),
      x REAL NOT NULL,
      y REAL NOT NULL,
      z REAL NOT NULL,
      facing TEXT NOT NULL CHECK (facing IN ('+x', '-x', '+z', '-z')),
      plan_key TEXT NOT NULL DEFAULT '',
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_wall_fixtures_home ON wall_fixtures(home_id, group_id);
  `);

  // Safe migrations for existing DBs
  const cols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'is_core')) {
    db.exec('ALTER TABLE users ADD COLUMN is_core INTEGER NOT NULL DEFAULT 0;');
    db.exec("UPDATE users SET is_core = 1 WHERE username IN ('menno', 'joscelyne', 'tim', 'chloe');");
  }
  ensureColumn(db, 'users', 'google_sub', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'users', 'last_seen_at', "TEXT NOT NULL DEFAULT ''");
  if (ensureColumn(db, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0')) {
    // Existing DBs: family accounts that have never signed in still carry their seeded
    // password, so make them pick their own on first sign-in.
    db.exec("UPDATE users SET must_change_password = 1 WHERE is_core = 1 AND last_seen_at = '';");
  }
  ensureColumn(db, 'users', 'alt_emails', "TEXT NOT NULL DEFAULT ''");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub != '';");
  ensureColumn(db, 'catalog_items', 'model_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'catalog_items', 'model_rotation_y', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'catalog_items', 'source_key', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'placed_items', 'model_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'placed_items', 'model_rotation_y', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'placed_items', 'mirrored', 'INTEGER NOT NULL DEFAULT 0');

  // One-time migration: accounts already linked to Google OAuth should not be stuck on a temporary password prompt
  const oauthPwFlag = 'migration.oauth_password_optional_v1_applied';
  const oauthPwDone = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(oauthPwFlag) as
    | { value: string }
    | undefined;
  if (!oauthPwDone) {
    db.exec(
      "UPDATE users SET password_hash = '', must_change_password = 0 WHERE google_sub != '' AND must_change_password = 1;"
    );
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(oauthPwFlag);
  }

  seedUsers(db);
  seedStarterCatalog(db, rootDir);
  seedDroneCaptures(db, rootDir);
  seedStarterLayoutsIfEmpty(db, rootDir);
  seedDefaultBookmarks(db);
  return db;
}

interface StarterSeedItem {
  id: string;
  name: string;
  category: string;
  store?: string;
  mountType: 'floor' | 'wall' | 'ceiling';
  ceilingMount?: 'flush' | 'pendant';
  defaultDropCm?: number;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  priceEur?: number;
  color?: string;
  shape?: string;
  isPlanar?: boolean;
  productUrl?: string;
}

function seedStarterCatalog(db: DatabaseSync, rootDir: string): void {
  const seedPath = path.join(rootDir, 'data/catalog/starter-library.json');
  if (!fs.existsSync(seedPath)) return;
  const items = JSON.parse(fs.readFileSync(seedPath, 'utf8')) as StarterSeedItem[];
  const upsert = db.prepare(`
    INSERT INTO catalog_items (
      id, name, category, store, mount_type, ceiling_mount, default_drop_cm,
      width_cm, depth_cm, height_cm, price_eur, color, shape, is_planar,
      image_url, product_url, is_starter
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 1)
    ON CONFLICT(id) DO NOTHING
  `);

  for (const item of items) {
    upsert.run(
      item.id,
      item.name,
      item.category,
      item.store ?? '',
      item.mountType,
      item.ceilingMount ?? 'flush',
      item.defaultDropCm ?? 0,
      item.widthCm,
      item.depthCm,
      item.heightCm,
      item.priceEur ?? 0,
      item.color ?? '#c8b8a6',
      item.shape ?? 'box',
      item.isPlanar ? 1 : 0,
      item.productUrl ?? ''
    );
  }
}

function seedUsers(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  if (existing.c > 0) return;

  const isProd = process.env.NODE_ENV === 'production';
  const roster = [
    {
      username: 'menno',
      displayName: 'Menno',
      email: process.env.SEED_MENNO_EMAIL || (isProd ? '' : 'menno@lapoterie.local'),
      password: process.env.SEED_MENNO_PASSWORD || (isProd ? '' : 'lapoterie-dev-9'),
      homeId: 9,
      isAdmin: 1,
      isCore: 1,
      eyeHeight: 1.82,
    },
    {
      username: 'joscelyne',
      displayName: 'Joscelyne',
      email: process.env.SEED_JOSCELYNE_EMAIL || (isProd ? '' : 'joscelyne@lapoterie.local'),
      password: process.env.SEED_JOSCELYNE_PASSWORD || (isProd ? '' : 'lapoterie-dev-9'),
      homeId: 9,
      isAdmin: 0,
      isCore: 1,
      eyeHeight: 1.65,
    },
    {
      username: 'tim',
      displayName: 'Tim',
      email: process.env.SEED_TIM_EMAIL || (isProd ? '' : 'tim@lapoterie.local'),
      password: process.env.SEED_TIM_PASSWORD || (isProd ? '' : 'lapoterie-dev-11'),
      homeId: 11,
      isAdmin: 0,
      isCore: 1,
      eyeHeight: 1.78,
    },
    {
      username: 'chloe',
      displayName: 'Chloe',
      email: process.env.SEED_CHLOE_EMAIL || (isProd ? '' : 'chloe@lapoterie.local'),
      password: process.env.SEED_CHLOE_PASSWORD || (isProd ? '' : 'lapoterie-dev-11'),
      homeId: 11,
      isAdmin: 0,
      isCore: 1,
      eyeHeight: 1.64,
    },
  ];

  const insert = db.prepare(`
    INSERT INTO users (username, email, display_name, password_hash, home_id, is_admin, is_core, eye_height_m, must_change_password)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  for (const u of roster) {
    if (!u.email || !u.password) {
      throw new Error(`Missing production seed env vars for user "${u.username}". Set SEED_${u.username.toUpperCase()}_EMAIL and SEED_${u.username.toUpperCase()}_PASSWORD.`);
    }
    insert.run(
      u.username,
      u.email.toLowerCase().trim(),
      u.displayName,
      hashPassword(u.password),
      u.homeId,
      u.isAdmin,
      u.isCore,
      u.eyeHeight
    );
  }
}

interface SeedDroneCapture {
  id: string;
  date: string;
  label: string;
  url: string;
  align: {
    x: number;
    z: number;
    widthM: number;
    heightM: number;
    rotationDeg: number;
  };
}

function seedDroneCaptures(db: DatabaseSync, rootDir: string): void {
  const configPath = path.join(rootDir, 'data/site/site_config.json');
  if (!fs.existsSync(configPath)) return;
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
    droneCaptures?: SeedDroneCapture[];
  };
  const captures = parsed.droneCaptures ?? [];
  const upsert = db.prepare(`
    INSERT INTO drone_captures (
      id, captured_date, label, url, filename,
      align_x, align_z, align_width_m, align_height_m, align_rotation_deg,
      is_seeded
    ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, 1)
    ON CONFLICT(id) DO NOTHING
  `);

  for (const c of captures) {
    upsert.run(
      c.id,
      c.date,
      c.label,
      c.url,
      c.align.x,
      c.align.z,
      c.align.widthM,
      c.align.heightM,
      c.align.rotationDeg
    );
  }
}

export interface StarterLayoutPlacement {
  catalogItemId: string;
  name?: string;
  store?: string;
  priceEur?: number;
  productUrl?: string;
  roomId: string;
  roomName: string;
  x: number;
  y?: number;
  z: number;
  rotationY?: number;
  widthCm?: number;
  depthCm?: number;
  heightCm?: number;
  dropCm?: number;
  color?: string;
  /** Picture for the item (e.g. the canvas of framed wall art), else the catalog picture. */
  imageUrl?: string;
  status?: 'Idea' | 'Approved' | 'Ordered' | 'Delivered';
  notes?: string;
}

interface StarterLayoutsFile {
  version: number;
  houses: Record<string, { source?: string; items: StarterLayoutPlacement[] }>;
}

function loadStarterLayoutItems(rootDir: string, homeId: 9 | 11): StarterLayoutPlacement[] {
  const layoutPath = path.join(rootDir, 'data/site/starter-layouts.json');
  if (!fs.existsSync(layoutPath)) return [];
  const parsed = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as StarterLayoutsFile;
  return parsed.houses?.[String(homeId)]?.items ?? [];
}

function insertStarterLayoutItems(
  db: DatabaseSync,
  rootDir: string,
  homeId: 9 | 11,
  opts?: { placedById?: number | null; placedByName?: string }
): PlacedItemRow[] {
  const placements = loadStarterLayoutItems(rootDir, homeId);
  if (placements.length === 0) return [];

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1)
  `);

  const placedById = opts?.placedById ?? null;
  const placedByName = opts?.placedByName ?? 'Builder Plan';

  for (const p of placements) {
    const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
    if (!cat) continue;
    insert.run(
      homeId,
      cat.id,
      p.name ?? cat.name,
      cat.category,
      p.store ?? cat.store,
      cat.mount_type,
      cat.ceiling_mount,
      p.dropCm ?? cat.default_drop_cm,
      p.roomId,
      p.roomName,
      p.x,
      p.y ?? 0.04,
      p.z,
      p.rotationY ?? 0,
      p.widthCm ?? cat.width_cm,
      p.depthCm ?? cat.depth_cm,
      p.heightCm ?? cat.height_cm,
      p.color ?? cat.color,
      cat.shape,
      cat.is_planar,
      p.imageUrl ?? cat.image_url,
      p.productUrl ?? cat.product_url,
      cat.model_url ?? '',
      cat.model_rotation_y ?? 0,
      p.priceEur ?? cat.price_eur,
      p.status ?? 'Idea',
      p.notes ?? '',
      placedById,
      placedByName
    );
  }

  return db
    .prepare('SELECT * FROM placed_items WHERE home_id = ? ORDER BY id ASC')
    .all(homeId) as unknown as PlacedItemRow[];
}

function seedStarterLayoutsIfEmpty(db: DatabaseSync, rootDir: string): void {
  const countStmt = db.prepare('SELECT COUNT(*) as c FROM placed_items WHERE home_id = ?');
  for (const homeId of [9, 11] as const) {
    const existing = countStmt.get(homeId) as { c: number };
    if (existing.c > 0) continue;
    db.exec('BEGIN');
    try {
      insertStarterLayoutItems(db, rootDir, homeId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  migrateHouse9IkeaKitchenV23(db, rootDir);
  migrateHouse9JotulStove(db);
  migrateHouse9And11Bathrooms(db, rootDir);
  migrateHouse9DiningTable(db, rootDir);
  migrateHouse9PaxAndVmc(db, rootDir);
  migrateHouse9GarageAppliances(db, rootDir);
  migrateHouse9AtelierUtilityWallV2(db, rootDir);
  migrateHouse9IkeaMasterLayoutV3(db, rootDir);
  migrateHouse9KitchenVmcAndPeninsulaV4(db, rootDir);
  migrateHouse9BathroomAndWcV5(db, rootDir);
  migrateHouse9Exe3GeometryV6(db, rootDir);
  migrateHouse9DiningAtPeninsulaV7(db, rootDir);
  migrateHouse9StoveWithoutFlueV8(db, rootDir);
  migrateHouse9VanityMirrorV9(db, rootDir);
  migrateHouse9NightstandsV10(db, rootDir);
  migrateHouse9DeskSetupV11(db, rootDir);
  migrateHouse9WcMirrorV12(db, rootDir);
  migrateHouse9SuitePaxTogetherV13(db, rootDir);
  migrateHouse9VanityMirrorRaiseV14(db, rootDir);
  migrateHouse9FeedbackWave2V15(db, rootDir);
  migrateHouse11PlanRdcLayout(db, rootDir);
  migrateHouse11PantryUtilityTechV3(db, rootDir);
  migrateHouse11CornerSofaMirrorsV4(db, rootDir);
  migrateHouse11FeedbackWave2V5(db, rootDir);
  migrateHouse11CozyV6(db, rootDir);
  migrateHouse11TerraceReplanV7(db, rootDir);
  migrateHouse11OutdoorKitchenCornerV8(db);
  migrateBohoRugsV1(db, rootDir);
  migrateHouse9IdanasMattressV1(db);
  seedWallFixturesV1(db, rootDir);
}

export interface WallFixtureRow {
  id: number;
  home_id: number;
  group_id: string;
  gang_idx: number;
  type: string;
  x: number;
  y: number;
  z: number;
  facing: string;
  plan_key: string;
  updated_by: number | null;
  updated_at: string;
}

export interface FixturePlanPlate {
  planKey: string;
  group: string;
  gang: number;
  type: string;
  x: number;
  y: number;
  z: number;
  facing: string;
}

/** Plan Electrique plates for a house ([] when the house has no electrical plan yet, e.g. House 11). */
export function loadFixturePlan(rootDir: string, homeId: number): FixturePlanPlate[] {
  const file = path.join(rootDir, 'data', 'site', `house${homeId}-fixtures.json`);
  if (!fs.existsSync(file)) return [];
  const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { plates?: FixturePlanPlate[] };
  return Array.isArray(doc.plates) ? doc.plates : [];
}

/** Replace every fixture of a house with its plan (seed and "Reset to plan"). Caller owns the transaction. */
export function writeFixturePlan(db: DatabaseSync, rootDir: string, homeId: number, userId: number | null): void {
  db.prepare('DELETE FROM wall_fixtures WHERE home_id = ?').run(homeId);
  const ins = db.prepare(
    'INSERT INTO wall_fixtures (home_id, group_id, gang_idx, type, x, y, z, facing, plan_key, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const p of loadFixturePlan(rootDir, homeId)) {
    ins.run(homeId, p.group, p.gang, p.type, p.x, p.y, p.z, p.facing, p.planKey, userId);
  }
}

/** Seed House 9 sockets/switches/taps from Plan Electrique v2 once (Menno 16/12: make them editable). */
function seedWallFixturesV1(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.wall_fixtures_seed_v1_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  db.exec('BEGIN');
  try {
    const has = db.prepare('SELECT COUNT(*) AS n FROM wall_fixtures WHERE home_id = 9').get() as { n: number };
    if (has.n === 0) {
      // No plan file (wrong rootDir, missing data): try again next boot instead of marking it done.
      if (loadFixturePlan(rootDir, 9).length === 0) {
        db.exec('COMMIT');
        return;
      }
      writeFixturePlan(db, rootDir, 9, null);
    }
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Replace-style House 9 migrations (v2–v5) delete Builder Plan rows and re-insert them from
 * the starter layout. This guard keeps the user's work: locked rows are never deleted (and
 * their starter copy is not re-inserted), and status/notes carry over to the new row of the
 * same room + catalog item.
 */
function guardBuilderPlanEdits(db: DatabaseSync, whereSql: string) {
  const rows = db
    .prepare(`SELECT room_id, catalog_item_id, status, notes, is_locked FROM placed_items WHERE ${whereSql} ORDER BY id`)
    .all() as { room_id: string; catalog_item_id: string; status: string; notes: string; is_locked: number }[];
  const pool = new Map<string, ({ status: string; notes: string } | 'locked')[]>();
  for (const r of rows) {
    const key = `${r.room_id}|${r.catalog_item_id}`;
    pool.set(key, [...(pool.get(key) ?? []), r.is_locked ? 'locked' : { status: r.status, notes: r.notes }]);
  }
  db.prepare(`DELETE FROM placed_items WHERE (${whereSql}) AND is_locked = 0`).run();
  return {
    take(roomId: string, catalogItemId: string) {
      return pool.get(`${roomId}|${catalogItemId}`)?.shift();
    },
  };
}

/**
 * One-time idempotent migration: House 9 walls now follow EXE-3 (0.44 m outer walls, 7 cm partitions)
 * and the kitchen follows IKEA "MASTER DESIGN FINAL (120cm VMC cabinet)". Every Builder Plan item
 * of House 9 that is not locked is MOVED IN PLACE to its new starter-layout position and size.
 * Unlike v1–v5 this never deletes or inserts rows: status, notes, price and links stay as the user
 * left them; locked rows stay where the user locked them; items the user deleted or renamed stay
 * deleted/renamed. Builder Plan items are matched by (catalog item, name) in id order. User-placed
 * items are never touched.
 */
function migrateHouse9Exe3GeometryV6(db: DatabaseSync, rootDir: string): void {
  moveHouse9BuilderPlanInPlace(db, rootDir, 'migration.house9_exe3_geometry_v6_applied');
}

/** v7: dining table with its short edge against the peninsula, long edge 90 cm from the north wall. */
function migrateHouse9DiningAtPeninsulaV7(db: DatabaseSync, rootDir: string): void {
  moveHouse9BuilderPlanInPlace(db, rootDir, 'migration.house9_dining_at_peninsula_v7_applied', (p) =>
    p.catalogItemId === 'dining-table' || p.catalogItemId === 'dining-chair'
  );
}

/** v8: Jøtul stove item is the 72 cm stove only (its flue through the roof moved into the house model). */
function migrateHouse9StoveWithoutFlueV8(db: DatabaseSync, rootDir: string): void {
  moveHouse9BuilderPlanInPlace(db, rootDir, 'migration.house9_stove_without_flue_v8_applied', (p) => p.catalogItemId === 'wood-stove');
}

/** v9: mirror above the SDE 1 double vanity — inserted once, only if SDE 1 has no mirror yet. */
function migrateHouse9VanityMirrorV9(db: DatabaseSync, rootDir: string): void {
  insertHouse9StarterItemsOnce(db, rootDir, 'migration.house9_sde1_vanity_mirror_v9_applied', (p) => p.catalogItemId === 'wall-mirror' && p.roomId === 'sde1');
}

/** v10: nightstands beside the Chambre 1, Chambre 2 and Suite beds — once, rooms that already have one are skipped. */
function migrateHouse9NightstandsV10(db: DatabaseSync, rootDir: string): void {
  insertHouse9StarterItemsOnce(db, rootDir, 'migration.house9_nightstands_v10_applied', (p) => p.catalogItemId === 'nightstand');
}

/** v11: 27" monitor and 14" laptop on the Bureau desk — once, skipped where the Bureau already has one. */
function migrateHouse9DeskSetupV11(db: DatabaseSync, rootDir: string): void {
  insertHouse9StarterItemsOnce(db, rootDir, 'migration.house9_bureau_desk_setup_v11_applied', (p) =>
    p.roomId === 'bureau' && (p.catalogItemId === 'desktop-monitor' || p.catalogItemId === 'laptop')
  );
}

/** v12: mirror above the hand basin in the separate WC — once, skipped if the WC already has a mirror. */
function migrateHouse9WcMirrorV12(db: DatabaseSync, rootDir: string): void {
  insertHouse9StarterItemsOnce(db, rootDir, 'migration.house9_wc_mirror_v12_applied', (p) => p.roomId === 'wc' && p.catalogItemId === 'wall-mirror');
}

/** v13: Suite PAX wardrobes side by side (the 200 cm unit closes the 25 cm gap) — rows moved in place. */
function migrateHouse9SuitePaxTogetherV13(db: DatabaseSync, rootDir: string): void {
  moveHouse9BuilderPlanInPlace(db, rootDir, 'migration.house9_suite_pax_together_v13_applied', (p) =>
    p.roomId === 'suite-parentale' && p.catalogItemId === 'wardrobe'
  );
}

/** v14: SDE 1 vanity mirror raised to 1.20–1.80 m so the vanity-wall sockets and switches stay visible. */
function migrateHouse9VanityMirrorRaiseV14(db: DatabaseSync, rootDir: string): void {
  moveHouse9BuilderPlanInPlace(db, rootDir, 'migration.house9_sde1_mirror_raise_v14_applied', (p) =>
    p.roomId === 'sde1' && p.catalogItemId === 'wall-mirror'
  );
}

/**
 * v15 (Menno feedback, 16/12): NORDEN corner sofa (Maisons du Monde, 248 × 170) with its back to the glass slider,
 * coffee table in front of it, garage workbench moved from beside the fridge to the west wall, gym corner
 * (rubber tiles + squat rack), corner floor plate under the stove. Unlocked Builder Plan rows only, moved in place
 * (status and the user's own notes, price and links are kept); once.
 */
function migrateHouse9FeedbackWave2V15(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_feedback_wave2_v15_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  const starter = loadStarterLayoutItems(rootDir, 9);
  const sofa = starter.find((p) => p.catalogItemId === 'sofa-corner' && p.roomId === 'piece-de-vie');
  db.exec('BEGIN');
  try {
    // Sofa: only the untouched Builder Plan row (still its starter name). Status is kept; the user's own notes,
    // price and link are kept when they wrote any (the NORDEN values fill only empty fields).
    if (sofa) {
      db.prepare(`
        UPDATE placed_items
           SET name = ?, x = ?, y = ?, z = ?, rotation_y = ?, width_cm = ?, depth_cm = ?, height_cm = ?, color = ?,
               store = CASE WHEN store = '' OR store = 'IKEA' THEN ? ELSE store END,
               price_eur = CASE WHEN price_eur = 0 OR price_eur = 1299 THEN ? ELSE price_eur END,
               product_url = CASE WHEN product_url = '' OR product_url LIKE '%ikea.com/fr/fr/cat/canapes-dangle%' THEN ? ELSE product_url END,
               notes = CASE WHEN notes = '' THEN ? ELSE notes END,
               version = version + 1, updated_at = datetime('now')
         WHERE home_id = 9 AND placed_by_name = 'Builder Plan' AND is_locked = 0
           AND catalog_item_id = 'sofa-corner' AND room_id = 'piece-de-vie' AND name = 'L-Shaped Living Sofa'
      `).run(
        sofa.name ?? '', sofa.x, sofa.y ?? 0.04, sofa.z, sofa.rotationY ?? 0, sofa.widthCm ?? 248, sofa.depthCm ?? 170,
        sofa.heightCm ?? 85, sofa.color ?? '#c9c7c2', sofa.store ?? '', sofa.priceEur ?? 0, sofa.productUrl ?? '', sofa.notes ?? ''
      );
    }
    // Workbench: move the unlocked Builder Plan bench in place (keeps its status and notes) to the west wall.
    const bench = starter.find((p) => p.catalogItemId === 'workbench' && p.roomId === 'atelier');
    if (bench) {
      db.prepare(`
        UPDATE placed_items
           SET x = ?, y = ?, z = ?, rotation_y = ?, width_cm = ?, depth_cm = ?, height_cm = ?,
               name = CASE WHEN name = 'Workshop Workbench' THEN ? ELSE name END,
               version = version + 1, updated_at = datetime('now')
         WHERE home_id = 9 AND placed_by_name = 'Builder Plan' AND is_locked = 0 AND room_id = 'atelier' AND catalog_item_id = 'workbench'
      `).run(bench.x, bench.y ?? 0.04, bench.z, bench.rotationY ?? 0, bench.widthCm ?? 180, bench.depthCm ?? 70, bench.heightCm ?? 88, bench.name ?? 'Workshop Workbench');
    }
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  moveHouse9BuilderPlanInPlace(db, rootDir, 'migration.house9_coffee_table_v15_applied', (p) =>
    (p.catalogItemId === 'coffee-table' || p.catalogItemId === 'armchair') && p.roomId === 'piece-de-vie'
  );
  insertHouse9StarterItemsOnce(db, rootDir, 'migration.house9_garage_gym_plate_v15_applied', (p) =>
    (p.roomId === 'atelier' && ['workbench', 'rubber-gym-mat', 'squat-rack'].includes(p.catalogItemId)) ||
    p.catalogItemId === 'stove-floor-plate-corner'
  );
  // "Cozier" (16/12): rugs under the three beds + hallway runner, paintings in Chambre 1/2 and the hallway.
  // Skipped per room where that room already has a rug / painting. The living-room rug gets its pattern if it has none.
  insertHouse9StarterItemsOnce(db, rootDir, 'migration.house9_cozy_v15_applied', (p) =>
    ['suite-parentale', 'chambre-1', 'chambre-2', 'degagement'].includes(p.roomId) && ['rug-large', 'framed-art'].includes(p.catalogItemId)
  );
  db.prepare(
    "UPDATE placed_items SET image_url = '/art/rug-kilim-tall.jpg' WHERE home_id = 9 AND room_id = 'piece-de-vie' AND catalog_item_id = 'rug-large' AND image_url = '' AND placed_by_name = 'Builder Plan'"
  ).run();
}

/**
 * Insert new House 9 starter items into an existing plan, once per flag. A room that already holds an item of the
 * same catalog id is skipped (the user may have placed or deleted their own), so nothing is ever duplicated.
 */
function insertHouse9StarterItemsOnce(
  db: DatabaseSync,
  rootDir: string,
  flagKey: string,
  only: (p: ReturnType<typeof loadStarterLayoutItems>[number]) => boolean
): void {
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  const placements = loadStarterLayoutItems(rootDir, 9).filter(only);
  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const roomHas = db.prepare('SELECT 1 FROM placed_items WHERE home_id = 9 AND room_id = ? AND catalog_item_id = ? LIMIT 1');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);
  const skipRooms = new Set(placements.filter((p) => roomHas.get(p.roomId, p.catalogItemId)).map((p) => `${p.roomId}|${p.catalogItemId}`));
  db.exec('BEGIN');
  try {
    for (const p of placements) {
      if (skipRooms.has(`${p.roomId}|${p.catalogItemId}`)) continue;
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      insert.run(
        9, cat.id, p.name ?? cat.name, cat.category, p.store ?? cat.store,
        cat.mount_type, cat.ceiling_mount, p.dropCm ?? cat.default_drop_cm, p.roomId, p.roomName,
        p.x, p.y ?? 0.04, p.z, p.rotationY ?? 0, p.widthCm ?? cat.width_cm, p.depthCm ?? cat.depth_cm, p.heightCm ?? cat.height_cm,
        p.color ?? cat.color, cat.shape, cat.is_planar, p.imageUrl ?? cat.image_url, p.productUrl ?? cat.product_url,
        cat.model_url ?? '', cat.model_rotation_y ?? 0, p.priceEur ?? cat.price_eur, p.status ?? 'Idea', p.notes ?? ''
      );
    }
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Move House 9 Builder Plan rows to their starter-layout positions, in place, once per flag:
 * keeps status/notes, skips locked rows, never inserts (deleted or renamed items stay that way).
 */
function moveHouse9BuilderPlanInPlace(
  db: DatabaseSync,
  rootDir: string,
  flagKey: string,
  only?: (p: ReturnType<typeof loadStarterLayoutItems>[number]) => boolean
): void {
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const placements = loadStarterLayoutItems(rootDir, 9).filter((p) => !only || only(p));
  if (placements.length === 0) return;

  const rows = db
    .prepare("SELECT id, catalog_item_id, name, is_locked FROM placed_items WHERE home_id = 9 AND placed_by_name = 'Builder Plan' ORDER BY id")
    .all() as { id: number; catalog_item_id: string; name: string; is_locked: number }[];
  const pool = new Map<string, number[]>();
  for (const r of rows) {
    const key = `${r.catalog_item_id}|${r.name}`;
    // locked rows still consume their match (so no other row is moved in their place) but are not updated
    pool.set(key, [...(pool.get(key) ?? []), r.is_locked ? -r.id : r.id]);
  }
  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const update = db.prepare(`
    UPDATE placed_items
       SET room_id = ?, room_name = ?, x = ?, y = ?, z = ?, rotation_y = ?,
           width_cm = ?, depth_cm = ?, height_cm = ?, version = version + 1, updated_at = datetime('now')
     WHERE id = ? AND is_locked = 0
  `);
  db.exec('BEGIN');
  try {
    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      const name = p.name ?? cat.name;
      const ids = pool.get(`${cat.id}|${name}`);
      if (!ids || ids.length === 0) continue; // deleted or renamed by the user: leave it that way
      const id = ids.shift() as number;
      if (id < 0) continue; // locked by the user
      update.run(
        p.roomId, p.roomName, p.x, p.y ?? 0.04, p.z, p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm, p.depthCm ?? cat.depth_cm, p.heightCm ?? cat.height_cm, id
      );
    }
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to upgrade House 9's
 * Bathroom (SDE 1) and Separate Toilet (WC):
 * - Frosted-glass Italian walk-in shower (120×90, east-wall matte-black rain column)
 * - Floating wall-mounted toilets (WC suspendu) in both SDE 1 and WC
 * - Tall 80×56 cm bathroom linen cabinet tucked in the niche behind the open SDE 1 door
 * - Wall-mounted electric towel heater (Sèche-Serviette) left of the double vanity
 * Preserves all user-placed items and all other rooms untouched.
 */
function migrateHouse9BathroomAndWcV5(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_bathroom_wc_v5_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const placements = loadStarterLayoutItems(rootDir, 9).filter(
    (p) => p.roomId === 'sde1' || p.roomId === 'wc'
  );
  if (placements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    const guard = guardBuilderPlanEdits(db, `home_id = 9 AND room_id IN ('sde1', 'wc') AND placed_by_name = 'Builder Plan'`);

    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      const kept = guard.take(p.roomId, cat.id);
      if (kept === 'locked') continue; // the user's locked row stays where it is
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        kept?.status ?? p.status ?? 'Idea',
        kept?.notes ?? p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to upgrade House 9's NW kitchen
 * corner to the 120×80 cm two-door VMC + hoover utility cabinet and shift the north kitchen
 * run (#6–#12), dining table, and 6 dining chairs east to match Menno's IKEA plan.
 * Preserves all user-placed items and all other kitchen/living/bedroom items untouched.
 */
function migrateHouse9KitchenVmcAndPeninsulaV4(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_kitchen_vmc_peninsula_v4_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const placements = loadStarterLayoutItems(rootDir, 9).filter((p) => {
    if (p.roomId !== 'piece-de-vie') return false;
    if (p.catalogItemId === 'dining-table' || p.catalogItemId === 'dining-chair') return true;
    const name = p.name ?? '';
    return (
      name.includes('VMC') ||
      name.startsWith('IKEA #6 ') ||
      name.startsWith('IKEA #7 ') ||
      name.startsWith('IKEA #8 ') ||
      name.startsWith('IKEA #9 ') ||
      name.startsWith('IKEA #10')
    );
  });
  if (placements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    const guard = guardBuilderPlanEdits(db, `home_id = 9 AND room_id = 'piece-de-vie' AND placed_by_name = 'Builder Plan' AND ( catalog_item_id IN ('dining-table', 'dining-chair') OR name LIKE '%VMC%' OR name LIKE 'IKEA #6 %' OR name LIKE 'IKEA #7 %' OR name LIKE 'IKEA #8 %' OR name LIKE 'IKEA #9 %' OR name LIKE 'IKEA #10%' )`);

    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      const kept = guard.take(p.roomId, cat.id);
      if (kept === 'locked') continue; // the user's locked row stays where it is
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        kept?.status ?? p.status ?? 'Idea',
        kept?.notes ?? p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to apply Menno & Joscelyne's
 * IKEA 3D master plan updates across House 9:
 * - Office (Bureau): 200×80 sofa-bed against north/WC wall + 160×80 desk against Master wall
 * - Master Bedroom (Suite Parentale): 160×200 bed facing east (headboard on west Bathroom wall) + 150+200 PAX sliding wardrobes on north wall
 * - Spare/Kids Bedrooms (Chambre 1 & 2): 160×200 beds + mirrored 200×60 PAX sliding wardrobes
 * - Kitchen NW VMC chase (white full-height plasterboard) & Atelier under-counter KARLBY washer/dryer (88×62 cm)
 * Preserves all user-placed items and all other rooms untouched.
 */
function migrateHouse9IkeaMasterLayoutV3(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_ikea_master_layout_v3_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const fullReplaceRooms = new Set(['bureau', 'suite-parentale', 'chambre-1', 'chambre-2']);
  const placements = loadStarterLayoutItems(rootDir, 9).filter(
    (p) =>
      fullReplaceRooms.has(p.roomId) ||
      (p.roomId === 'piece-de-vie' && (p.name ?? '').includes('VMC')) ||
      (p.roomId === 'atelier' && (p.catalogItemId === 'washing-machine' || p.catalogItemId === 'tumble-dryer'))
  );
  if (placements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    const guard = guardBuilderPlanEdits(db, `home_id = 9 AND placed_by_name = 'Builder Plan' AND ( room_id IN ('bureau', 'suite-parentale', 'chambre-1', 'chambre-2') OR (room_id = 'piece-de-vie' AND name LIKE '%VMC%') OR (room_id = 'atelier' AND catalog_item_id IN ('washing-machine', 'tumble-dryer')) )`);

    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      const kept = guard.take(p.roomId, cat.id);
      if (kept === 'locked') continue; // the user's locked row stays where it is
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        kept?.status ?? p.status ?? 'Idea',
        kept?.notes ?? p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to realign House 9's
 * Atelier back-kitchen utility wall (#17–#22 + Washing Machine L-L + Tumble Dryer S-L)
 * 19 cm north so every unit clears the south plasterboard wall (-2.406 m) with zero
 * clipping, while ensuring all 4 Atelier appliances are present and leaving user items untouched.
 */
function migrateHouse9AtelierUtilityWallV2(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_atelier_utility_wall_v2_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const targetIds = new Set([
    'kitchen-base',
    'kitchen-wall-cab',
    'washing-machine',
    'tumble-dryer',
    'tall-fridge',
    'water-softener',
  ]);
  const placements = loadStarterLayoutItems(rootDir, 9).filter(
    (p) => p.roomId === 'atelier' && targetIds.has(p.catalogItemId)
  );
  if (placements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    const guard = guardBuilderPlanEdits(db, `home_id = 9 AND placed_by_name = 'Builder Plan' AND room_id = 'atelier' AND catalog_item_id IN ( 'kitchen-base', 'kitchen-wall-cab', 'washing-machine', 'tumble-dryer', 'tall-fridge', 'water-softener' )`);

    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      const kept = guard.take(p.roomId, cat.id);
      if (kept === 'locked') continue; // the user's locked row stays where it is
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        kept?.status ?? p.status ?? 'Idea',
        kept?.notes ?? p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}


/**
 * One-time idempotent migration for existing production DBs to refresh House 11's
 * Builder Plan furniture to the exact Plan RDC A3_12 & Plan RDC - Sanitaires_22
 * coordinates (aligned Bureau desk & WC toilet, Dressing walk-in closet wardrobes,
 * Coin télé 65" wall-mounted TV, airy Salon, ensuite Sde 2/3 & bedrooms) while
 * leaving any user-placed items and House 9 untouched.
 */
function migrateHouse11PlanRdcLayout(db: DatabaseSync, rootDir: string): void {
  // v2: washer & dryer moved onto the L.L. / S.L. hookups of Plan RDC - Sanitaires_22 (x 7.60..8.80).
  const flagKey = 'migration.house11_plan_rdc_v2_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const placements = loadStarterLayoutItems(rootDir, 11);
  if (placements.length === 0) return;

  db.exec('BEGIN');
  try {
    db.prepare("DELETE FROM placed_items WHERE home_id = 11 AND placed_by_name = 'Builder Plan'").run();
    insertStarterLayoutItems(db, rootDir, 11);
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Insert the starter-layout items of a house that match `pick` and are missing from the DB as Builder Plan
 * rows (matched by room + name, counted, so 3 identical wall cabinets are 3 rows). Never touches other rows.
 */
function insertMissingStarterItems(
  db: DatabaseSync,
  rootDir: string,
  homeId: 9 | 11,
  pick: (p: StarterLayoutPlacement) => boolean
): void {
  const wanted = loadStarterLayoutItems(rootDir, homeId).filter(pick);
  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const countSame = db.prepare(
    "SELECT COUNT(*) AS n FROM placed_items WHERE home_id = ? AND placed_by_name = 'Builder Plan' AND room_id = ? AND name = ?"
  );
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);
  const seen = new Map<string, number>();
  for (const p of wanted) {
    const name = p.name ?? '';
    const key = `${p.roomId}|${name}`;
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    const existing = (countSame.get(homeId, p.roomId, name) as { n: number }).n;
    if (existing >= nth) continue;
    const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
    if (!cat) continue;
    insert.run(
      homeId, cat.id, p.name ?? cat.name, cat.category, p.store ?? cat.store,
      cat.mount_type, cat.ceiling_mount, p.dropCm ?? cat.default_drop_cm, p.roomId, p.roomName,
      p.x, p.y ?? 0.04, p.z, p.rotationY ?? 0,
      p.widthCm ?? cat.width_cm, p.depthCm ?? cat.depth_cm, p.heightCm ?? cat.height_cm,
      p.color ?? cat.color, cat.shape, cat.is_planar, p.imageUrl ?? cat.image_url, p.productUrl ?? cat.product_url,
      cat.model_url ?? '', cat.model_rotation_y ?? 0, p.priceEur ?? cat.price_eur,
      p.status ?? 'Idea', p.notes ?? ''
    );
  }
}

/**
 * House 11 v3 (Menno, 16/12): pantry L-counter + coffee station + Magimix, Buanderie worktop over the
 * washer & dryer and BILLY food storage, Local technique (GTL, water softener, thermodynamic water
 * heater), Chambre 2 wardrobe moved to the NW-corner furniture spot of Plan RDC - Sanitaires_22.
 * Targeted: only inserts the new Builder Plan items that are missing (matched by room + name) and moves
 * the Chambre 2 Builder Plan wardrobe unless it is locked. Other rows, locks, status and notes are kept.
 */
function migrateHouse11PantryUtilityTechV3(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house11_pantry_utility_tech_v3_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const newRooms = new Set(['cuisine', 'buanderie', 'local-tech']);
  const newIds = new Set(['kitchen-base', 'kitchen-wall-cab', 'coffee-machine', 'food-processor', 'worktop', 'wardrobe', 'electrical-panel', 'water-softener', 'ecs-tank']);
  const isNew = (p: StarterLayoutPlacement) =>
    newRooms.has(p.roomId) &&
    newIds.has(p.catalogItemId) &&
    typeof p.name === 'string' &&
    /^(Pantry |Coffee Station|Magimix|Buanderie Worktop|IKEA BILLY|GTL|Adoucisseur|Chauffe-eau thermodynamique)/.test(p.name);
  const wardrobe = loadStarterLayoutItems(rootDir, 11).find((p) => p.roomId === 'chambre-2' && p.catalogItemId === 'wardrobe');

  db.exec('BEGIN');
  try {
    insertMissingStarterItems(db, rootDir, 11, isNew);
    if (wardrobe) {
      db.prepare(`
        UPDATE placed_items
        SET name = ?, x = ?, y = ?, z = ?, rotation_y = ?, width_cm = ?, depth_cm = ?, version = version + 1
        WHERE home_id = 11 AND placed_by_name = 'Builder Plan' AND room_id = 'chambre-2'
          AND catalog_item_id = 'wardrobe' AND is_locked = 0
      `).run(
        wardrobe.name ?? 'Wardrobe (PAX 100)', wardrobe.x, wardrobe.y ?? 0.04, wardrobe.z,
        wardrobe.rotationY ?? 0, wardrobe.widthCm ?? 100, wardrobe.depthCm ?? 58
      );
    }
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * House 11 v4 (Menno, 16/12): Coin télé corner sofa replaces the 3-seat + west 2-seat sofas (unless locked),
 * and mirrors over the vanities in SDE 1, Sde 2 and Sde 3. Inserts only what is missing.
 */
/**
 * Menno 16/12: the IKEA IDANÄS 160×200 storage bed he imported into the Suite came without a mattress (IKEA sells
 * them apart). Adds one 160×200×22 cm mattress on its slats, once, only while that bed exists and the Suite has no
 * mattress yet. Slat top = 37 cm above the bed's base, measured on its IKEA 3D model; the mattress is pushed against
 * the headboard (2 cm towards it from the frame centre). The mattress model itself (22 cm) is an estimate.
 */
function migrateHouse9IdanasMattressV1(db: DatabaseSync): void {
  const flagKey = 'migration.house9_idanas_mattress_v1_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  const bed = db
    .prepare("SELECT x, y, z, rotation_y FROM placed_items WHERE home_id = 9 AND room_id = 'suite-parentale' AND name LIKE 'IDAN%' ORDER BY id DESC LIMIT 1")
    .get() as { x: number; y: number; z: number; rotation_y: number } | undefined;
  if (!bed) return; // not placed (yet): try again on the next start
  const cat = db.prepare("SELECT * FROM catalog_items WHERE id = 'mattress'").get() as unknown as CatalogItemRow | undefined;
  const has = db.prepare("SELECT 1 FROM placed_items WHERE home_id = 9 AND room_id = 'suite-parentale' AND catalog_item_id = 'mattress' LIMIT 1").get();
  db.exec('BEGIN');
  try {
    if (cat && !has) {
      // local (0, -0.02) towards the headboard (local -Z) -> world
      const lz = -0.02;
      const x = bed.x + Math.sin(bed.rotation_y) * lz;
      const z = bed.z + Math.cos(bed.rotation_y) * lz;
      db.prepare(`
        INSERT INTO placed_items (
          home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
          x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url,
          model_rotation_y, price_eur, status, notes, is_locked, placed_by_id, placed_by_name, version
        ) VALUES (9, 'mattress', 'Mattress 160×200 (IDANÄS)', ?, 'IKEA', 'floor', 'flush', 0, 'suite-parentale', 'Suite Parentale',
          ?, ?, ?, ?, 160, 200, 22, ?, ?, 0, '', '', '', 0, 0, 'Idea',
          'On the IDANÄS slats (37 cm). Which IKEA mattress is not chosen yet; 22 cm thickness is an estimate.', 0, NULL, 'Builder Plan', 1)
      `).run(cat.category, x, bed.y + 0.37, z, bed.rotation_y, cat.color, cat.shape);
    }
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Both houses (Joscelyne + Menno, 16/12): warmer boho rug patterns, no runner in the House 9 hallway, office paintings. Builder Plan rugs
 * that still show one of the first patterns (/art/rug-*.jpg) get the new one; rugs with the user's own picture
 * are left alone. The hallway runner is removed only while unlocked. Once.
 */
function migrateBohoRugsV1(db: DatabaseSync, rootDir: string): void {
  // House 9 lounge / TV corner (Menno 16/12): corner sofa in the glass-slider / TV-wall corner facing the TV, with
  // coffee table, armchair, TV console and rug moved with it (in place: status and notes kept; locked rows stay).
  moveHouse9BuilderPlanInPlace(db, rootDir, 'migration.house9_lounge_corner_v16_applied', (p) =>
    p.roomId === 'piece-de-vie' && ['sofa-corner', 'coffee-table', 'armchair', 'tv-console', 'rug-large'].includes(p.catalogItemId)
  );
  const flagKey = 'migration.boho_rugs_v1_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  const byName: [number, string, string][] = [
    [11, 'Area Rug (Salon)', 'boho-medallion-tall'],
    [11, 'Rug (Chambre 1, under the bed)', 'boho-medallion'],
    [11, 'Rug (Chambre 2, under the bed)', 'boho-faded'],
    [11, 'Rug (Chambre 3, under the bed)', 'boho-jute'],
    [11, 'Rug (Coin télé)', 'boho-kilim-small'],
    [9, 'Rug (Suite, under the bed)', 'boho-medallion'],
    [9, 'Rug (Chambre 1, under the bed)', 'boho-jute'],
    [9, 'Rug (Chambre 2, under the bed)', 'boho-kilim'],
  ];
  const upd = db.prepare(
    "UPDATE placed_items SET image_url = ?, version = version + 1, updated_at = datetime('now') WHERE home_id = ? AND name = ? AND catalog_item_id = 'rug-large' AND placed_by_name = 'Builder Plan' AND (image_url = '' OR image_url LIKE '/art/rug-%')"
  );
  db.exec('BEGIN');
  try {
    for (const [home, name, img] of byName) upd.run(`/art/${img}.jpg`, home, name);
    db.prepare(
      "UPDATE placed_items SET image_url = '/art/boho-faded-tall.jpg', version = version + 1, updated_at = datetime('now') WHERE home_id = 9 AND room_id = 'piece-de-vie' AND catalog_item_id = 'rug-large' AND placed_by_name = 'Builder Plan' AND (image_url = '' OR image_url LIKE '/art/rug-%')"
    ).run();
    db.prepare(
      "DELETE FROM placed_items WHERE home_id = 9 AND name = 'Runner (Dégagement)' AND placed_by_name = 'Builder Plan' AND is_locked = 0"
    ).run();
    // Office paintings (Menno 16/12): added by room + name, never doubled.
    insertMissingStarterItems(db, rootDir, 9, (p) => p.roomId === 'bureau' && p.catalogItemId === 'framed-art');
    insertMissingStarterItems(db, rootDir, 11, (p) => p.name === 'Painting (Bureau, above desk)');
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** v8 (Menno 16/12): the outdoor kitchen moves to the corner of the hall/bureau bay and the salon wall. Unlocked Builder Plan row only; once. */
function migrateHouse11OutdoorKitchenCornerV8(db: DatabaseSync): void {
  const flagKey = 'migration.house11_outdoor_kitchen_corner_v8_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  db.exec('BEGIN');
  try {
    db.prepare(
      "UPDATE placed_items SET x = -1.515, z = 5.41, rotation_y = 1.5708, version = version + 1, updated_at = datetime('now') WHERE home_id = 11 AND room_id = 'terrasse' AND catalog_item_id = 'outdoor-kitchen' AND placed_by_name = 'Builder Plan' AND is_locked = 0"
    ).run();
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * v7 (Menno 16/12): terrace re-plan. Sun loungers removed; outdoor sofa + coffee table to the wall section between the
 * glass slider and the door; dining table + 4 chairs to the east end; new outdoor kitchen with grill in the south-east corner.
 * Only unlocked Builder Plan rows move or go (status, notes, prices kept); once.
 */
function migrateHouse11TerraceReplanV7(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house11_terrace_replan_v7_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  const where = "home_id = 11 AND room_id = 'terrasse' AND placed_by_name = 'Builder Plan' AND is_locked = 0";
  const move = db.prepare(
    `UPDATE placed_items SET x = ?, z = ?, rotation_y = ?, version = version + 1, updated_at = datetime('now') WHERE ${where} AND catalog_item_id = ?`
  );
  const moveId = db.prepare(
    "UPDATE placed_items SET x = ?, z = ?, rotation_y = ?, version = version + 1, updated_at = datetime('now') WHERE id = ?"
  );
  db.exec('BEGIN');
  try {
    db.prepare(`DELETE FROM placed_items WHERE ${where} AND catalog_item_id = 'sun-lounger'`).run();
    move.run(4.475, 4.845, 0, 'outdoor-lounge-sofa');
    move.run(4.475, 5.92, 0, 'outdoor-coffee-table');
    // Chairs follow the table only when the table itself moves (a locked table keeps its chairs).
    const tableMoved = Number(move.run(9.3, 6.85, 1.5708, 'outdoor-dining-table').changes) > 0;
    const chairs = !tableMoved ? [] : db.prepare(`SELECT id FROM placed_items WHERE ${where} AND catalog_item_id = 'outdoor-chair' ORDER BY id`).all() as Array<{ id: number }>;
    const spots: Array<[number, number, number]> = [
      [8.545, 6.35, 1.5708],
      [8.545, 7.35, 1.5708],
      [10.055, 6.35, -1.5708],
      [10.055, 7.35, -1.5708],
    ];
    chairs.slice(0, spots.length).forEach((c, i) => moveId.run(...spots[i], c.id));
    insertMissingStarterItems(db, rootDir, 11, (p) => p.name === 'Outdoor Kitchen with Grill');
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * v6 ("cozier", 16/12): rugs under the three bedroom beds and in the Coin télé, a painting in the hall, and a pattern
 * on the salon rug. Inserted once, by room + name (no doubles); the salon rug only gets a picture if it has none.
 */
function migrateHouse11CozyV6(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house11_cozy_v6_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  const NEW = new Set([
    'Rug (Chambre 1, under the bed)',
    'Rug (Chambre 2, under the bed)',
    'Rug (Chambre 3, under the bed)',
    'Rug (Coin télé)',
    'Painting (Hall)',
  ]);
  db.exec('BEGIN');
  try {
    insertMissingStarterItems(db, rootDir, 11, (p) => NEW.has(p.name ?? ''));
    db.prepare(
      "UPDATE placed_items SET image_url = '/art/rug-berber-tall.jpg' WHERE home_id = 11 AND name = 'Area Rug (Salon)' AND image_url = '' AND placed_by_name = 'Builder Plan'"
    ).run();
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * v5 (Tim & Chloe feedback, 16/12): second nightstands in Chambre 2 and 3, monitor + laptop on the Bureau desk,
 * 9 paintings (Coin télé, Salon, bedrooms, Bureau); rug + coffee table at the salon sofa; the 2-seat sofa in the Coin télé is replaced by a coffee table
 * and a side table; the 220 cm dining table and its 6 chairs are replaced by an extendable 150–200 × 80 cm table
 * (short side on the salon south wall) with 4 chairs. Only unlocked Builder Plan rows are removed. New rows are
 * inserted once, matched by room + name, so nothing doubles.
 * Floors are tiles everywhere: saved oak floor choices of House 11 are removed once, so the tile default shows.
 */
function migrateHouse11FeedbackWave2V5(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house11_feedback_wave2_v5_applied';
  const already = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  db.exec('BEGIN');
  try {
    db.prepare(`
      DELETE FROM placed_items
      WHERE home_id = 11 AND placed_by_name = 'Builder Plan' AND is_locked = 0
        AND ((room_id = 'salon' AND catalog_item_id IN ('dining-table-large', 'dining-chair'))
          OR (room_id = 'coin-tele' AND name = 'TV Room 2-Seat Sofa (East)'))
    `).run();
    // Rows the family locked stay where they are; then the new pieces that would land on them are not added.
    const lockedLeft = (sql: string) => (db.prepare(`SELECT COUNT(*) AS n FROM placed_items WHERE home_id = 11 AND ${sql}`).get() as { n: number }).n > 0;
    const keepOldDining = lockedLeft("is_locked = 1 AND placed_by_name = 'Builder Plan' AND room_id = 'salon' AND catalog_item_id IN ('dining-table-large', 'dining-chair')");
    const keepOldSofa = lockedLeft("is_locked = 1 AND room_id = 'coin-tele' AND name = 'TV Room 2-Seat Sofa (East)'");
    insertMissingStarterItems(
      db,
      rootDir,
      11,
      (p) =>
        (!keepOldDining && p.roomId === 'salon' && (p.catalogItemId === 'dining-table-extendable' || p.catalogItemId === 'dining-chair')) ||
        (p.roomId === 'salon' && (p.catalogItemId === 'rug-large' || p.catalogItemId === 'coffee-table')) ||
        (p.roomId === 'coin-tele' && (p.catalogItemId === 'coffee-table' || (!keepOldSofa && p.catalogItemId === 'side-table'))) ||
        p.catalogItemId === 'framed-art' ||
        (p.catalogItemId === 'nightstand' && (p.name ?? '').startsWith('Nightstand (')) ||
        (p.roomId === 'bureau' && (p.catalogItemId === 'desktop-monitor' || p.catalogItemId === 'laptop'))
    );
    db.prepare("DELETE FROM room_finishes WHERE home_id = 11 AND surface = 'floor' AND finish_id LIKE 'floor-oak-%'").run();
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function migrateHouse11CornerSofaMirrorsV4(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house11_corner_sofa_mirrors_v4_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;
  db.exec('BEGIN');
  try {
    db.prepare(`
      DELETE FROM placed_items
      WHERE home_id = 11 AND placed_by_name = 'Builder Plan' AND room_id = 'coin-tele' AND is_locked = 0
        AND name IN ('TV Room 3-Seat Sofa', 'TV Room 2-Seat Sofa (West)')
    `).run();
    insertMissingStarterItems(
      db,
      rootDir,
      11,
      (p) =>
        (p.roomId === 'coin-tele' && p.catalogItemId === 'sofa-corner') ||
        (['sde1', 'sde2', 'sde3'].includes(p.roomId) && p.catalogItemId === 'wall-mirror')
    );
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to insert House 9's
 * 4 Atelier/Garage appliances (Washing Machine L-L, Tumble Dryer S-L,
 * 200×70 cm Tall Fridge-Freezer, and Water Softener) without touching any
 * other Builder Plan or user-placed items.
 */
function migrateHouse9GarageAppliances(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_garage_appliances_v1_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const applianceIds = new Set(['washing-machine', 'tumble-dryer', 'tall-fridge', 'water-softener']);
  const placements = loadStarterLayoutItems(rootDir, 9).filter(
    (p) => p.roomId === 'atelier' && applianceIds.has(p.catalogItemId)
  );
  if (placements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    db.prepare(`
      DELETE FROM placed_items
      WHERE home_id = 9
        AND placed_by_name = 'Builder Plan'
        AND room_id = 'atelier'
        AND catalog_item_id IN ('washing-machine', 'tumble-dryer', 'tall-fridge', 'water-softener')
    `).run();

    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        p.status ?? 'Idea',
        p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to upgrade House 9's
 * Builder Plan wardrobes (Suite 150+200 PAX, Chambre 1 & 2 200×60 PAX against
 * exterior walls, Entrée 200×60 PAX), plan-aligned Chambre 1 bed, and the
 * 80×80 cm NW kitchen corner double-flow VMC cabinet.
 */
function migrateHouse9PaxAndVmc(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_pax_and_vmc_v1_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const placements = loadStarterLayoutItems(rootDir, 9).filter(
    (p) =>
      ((p.roomId === 'suite-parentale' || p.roomId === 'chambre-1' || p.roomId === 'chambre-2') &&
        p.catalogItemId === 'wardrobe') ||
      (p.roomId === 'entree' && p.catalogItemId === 'coat-closet') ||
      (p.roomId === 'chambre-1' && (p.catalogItemId === 'bed-double' || p.catalogItemId === 'nightstand')) ||
      (p.roomId === 'piece-de-vie' && (p.name ?? '').includes('VMC'))
  );
  if (placements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    db.prepare(`
      DELETE FROM placed_items
      WHERE home_id = 9
        AND placed_by_name = 'Builder Plan'
        AND (
          (room_id IN ('suite-parentale', 'chambre-1', 'chambre-2') AND catalog_item_id = 'wardrobe')
          OR (room_id = 'entree' AND catalog_item_id = 'coat-closet')
          OR (room_id = 'chambre-1' AND catalog_item_id IN ('bed-double', 'nightstand'))
          OR (room_id = 'piece-de-vie' AND name LIKE '%VMC%')
        )
    `).run();

    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        p.status ?? 'Idea',
        p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to replace House 9's
 * legacy Builder Plan dining table, chairs & peninsula bar stools with the exact
 * 200×80 cm dining table (short side against the kitchen peninsula) and 6 chairs.
 */
function migrateHouse9DiningTable(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_dining_200x80_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const diningIds = new Set(['dining-table', 'dining-chair']);
  const placements = loadStarterLayoutItems(rootDir, 9).filter(
    (p) => p.roomId === 'piece-de-vie' && diningIds.has(p.catalogItemId)
  );
  if (placements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    db.prepare(`
      DELETE FROM placed_items
      WHERE home_id = 9
        AND placed_by_name = 'Builder Plan'
        AND room_id = 'piece-de-vie'
        AND catalog_item_id IN ('dining-table', 'dining-chair', 'bar-stool')
    `).run();

    for (const p of placements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        p.status ?? 'Idea',
        p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to replace legacy
 * Builder Plan bathroom fixtures in House 9 (SDE 1) and House 11 (Sde 1/2/3)
 * with the exact plan-verified fixture orientations & positions.
 */
function migrateHouse9And11Bathrooms(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.bathrooms_plan_v2_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  const targetRoomsByHouse: Record<9 | 11, string[]> = {
    9: ['sde1'],
    11: ['sde1', 'sde2', 'sde3'],
  };

  db.exec('BEGIN');
  try {
    for (const homeId of [9, 11] as const) {
      const rooms = targetRoomsByHouse[homeId];
      const placeholders = loadStarterLayoutItems(rootDir, homeId).filter((p) =>
        rooms.includes(p.roomId)
      );
      if (placeholders.length === 0) continue;

      const roomListSql = rooms.map(() => '?').join(', ');
      db.prepare(
        `DELETE FROM placed_items WHERE home_id = ? AND placed_by_name = 'Builder Plan' AND room_id IN (${roomListSql})`
      ).run(homeId, ...rooms);

      for (const p of placeholders) {
        const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
        if (!cat) continue;
        insert.run(
          homeId,
          cat.id,
          p.name ?? cat.name,
          cat.category,
          p.store ?? cat.store,
          cat.mount_type,
          cat.ceiling_mount,
          p.dropCm ?? cat.default_drop_cm,
          p.roomId,
          p.roomName,
          p.x,
          p.y ?? 0.04,
          p.z,
          p.rotationY ?? 0,
          p.widthCm ?? cat.width_cm,
          p.depthCm ?? cat.depth_cm,
          p.heightCm ?? cat.height_cm,
          p.color ?? cat.color,
          cat.shape,
          cat.is_planar,
          p.imageUrl ?? cat.image_url,
          p.productUrl ?? cat.product_url,
          cat.model_url ?? '',
          cat.model_rotation_y ?? 0,
          p.priceEur ?? cat.price_eur,
          p.status ?? 'Idea',
          p.notes ?? ''
        );
      }
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs to update House 9's
 * wood stove to the exact Jøtul F 105 R B (41×33 cm, 45° toward living room)
 * tucked beside the 1.2 m fireproof wall next to the bedroom hallway.
 */
function migrateHouse9JotulStove(db: DatabaseSync): void {
  const flagKey = 'migration.house9_jotul_f105rb_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE placed_items
      SET
        name = 'Jøtul F 105 R B',
        store = 'Jøtul',
        product_url = 'https://www.jotul.com/fr/produits/poeles-a-bois/jotul-f-105-r-b',
        x = 0.28,
        y = 0.04,
        z = -0.98,
        width_cm = 41,
        depth_cm = 33,
        height_cm = 220,
        rotation_y = 2.3562,
        color = '#1f2226',
        status = 'Approved',
        notes = 'Jøtul F 105 R B (410×325×690 mm body + Ø125 mm flue, 4.9 kW, 83%) · 45° toward living room next to 1.2 m fireproof wall',
        updated_at = datetime('now')
      WHERE home_id = 9 AND catalog_item_id = 'wood-stove'
    `).run();

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * One-time idempotent migration for existing production DBs that were already seeded
 * before PR #49 imported Menno & Joscelyne's IKEA MASTER DESIGN v2.3 FINAL kitchen.
 * Replaces only the old Builder Plan kitchen/scullery starter units in House 9 with
 * the 22 exact IKEA v2.3 items, leaving all other rooms and user edits intact.
 */
function migrateHouse9IkeaKitchenV23(db: DatabaseSync, rootDir: string): void {
  const flagKey = 'migration.house9_ikea_v2_3_applied';
  const already = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(flagKey) as { value?: string } | undefined;
  if (already?.value === '1') return;

  const hasIkeaV23 = db
    .prepare("SELECT COUNT(*) as c FROM placed_items WHERE home_id = 9 AND notes LIKE '%IKEA v2.3%'")
    .get() as { c: number };

  if (hasIkeaV23.c > 0) {
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    return;
  }

  const ikeaPlacements = loadStarterLayoutItems(rootDir, 9).filter((p) =>
    (p.notes ?? '').includes('IKEA v2.3')
  );
  if (ikeaPlacements.length === 0) return;

  const getCatalog = db.prepare('SELECT * FROM catalog_items WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO placed_items (
      home_id, catalog_item_id, name, category, store,
      mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm,
      color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'Builder Plan', 1)
  `);

  db.exec('BEGIN');
  try {
    // Remove only the old Builder Plan kitchen/scullery starter placeholders in House 9
    db.prepare(`
      DELETE FROM placed_items
      WHERE home_id = 9
        AND placed_by_name = 'Builder Plan'
        AND room_id IN ('piece-de-vie', 'atelier')
        AND (
          category = 'kitchen'
          OR catalog_item_id IN (
            'kitchen-base', 'kitchen-tall', 'kitchen-wall-cab',
            'kitchen-island', 'kitchen-peninsula', 'kitchen-sink',
            'kitchen-hob', 'kitchen-hood', 'fridge', 'dishwasher'
          )
        )
    `).run();

    for (const p of ikeaPlacements) {
      const cat = getCatalog.get(p.catalogItemId) as unknown as CatalogItemRow | undefined;
      if (!cat) continue;
      insert.run(
        9,
        cat.id,
        p.name ?? cat.name,
        cat.category,
        p.store ?? cat.store,
        cat.mount_type,
        cat.ceiling_mount,
        p.dropCm ?? cat.default_drop_cm,
        p.roomId,
        p.roomName,
        p.x,
        p.y ?? 0.04,
        p.z,
        p.rotationY ?? 0,
        p.widthCm ?? cat.width_cm,
        p.depthCm ?? cat.depth_cm,
        p.heightCm ?? cat.height_cm,
        p.color ?? cat.color,
        cat.shape,
        cat.is_planar,
        p.imageUrl ?? cat.image_url,
        p.productUrl ?? cat.product_url,
        cat.model_url ?? '',
        cat.model_rotation_y ?? 0,
        p.priceEur ?? cat.price_eur,
        p.status ?? 'Approved',
        p.notes ?? ''
      );
    }

    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
    ).run(flagKey);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function resetStarterLayoutForHouse(
  db: DatabaseSync,
  homeId: 9 | 11,
  opts?: { placedById?: number | null; placedByName?: string; rootDir?: string }
): { deletedIds: number[]; items: PlacedItemRow[] } {
  const rootDir = opts?.rootDir ?? dbRootDirs.get(db) ?? process.cwd();
  db.exec('BEGIN');
  try {
    const existingRows = db
      .prepare('SELECT id FROM placed_items WHERE home_id = ?')
      .all(homeId) as Array<{ id: number }>;
    const deletedIds = existingRows.map((r) => r.id);
    db.prepare('DELETE FROM placed_items WHERE home_id = ?').run(homeId);
    const items = insertStarterLayoutItems(db, rootDir, homeId, opts);
    db.exec('COMMIT');
    return { deletedIds, items };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

interface DefaultBookmarkSeed {
  id: string;
  homeId: number | null;
  title: string;
  description: string;
  pos: [number, number, number];
  target: [number, number, number];
  sunMonth: number;
  sunHour: number;
  mode: 'orbit' | 'walk' | 'plan2d';
  sortOrder: number;
}

/**
 * Curated views (Menno, 16/12): 4 per house + 2 for the whole site, grouped by house.
 * Positions come from each house's own frame (house*.json rooms and placement), eye height
 * 1.65 m in walk views. Editing this list updates existing databases on start (see below).
 */
const DEFAULT_CAMERA_BOOKMARKS: DefaultBookmarkSeed[] = [
  {
    id: 'v2-h9-arrival',
    homeId: 9,
    title: 'Arrival at the front door',
    description: 'Walk up to the entrance from the drive, eye level.',
    pos: [5.34, 1.51, -12.88],
    target: [0.69, 1.36, -3.99],
    sunMonth: 5,
    sunHour: 10,
    mode: 'walk',
    sortOrder: 110,
  },
  {
    id: 'v2-h9-living',
    homeId: 9,
    title: 'Living room under the cathedral ceiling',
    description: 'From the terrace doors back across the vaulted living room to the kitchen.',
    pos: [-5.94, 1.51, 1.49],
    target: [2.51, 2.26, 0.33],
    sunMonth: 3,
    sunHour: 11,
    mode: 'walk',
    sortOrder: 120,
  },
  {
    id: 'v2-h9-terrace',
    homeId: 9,
    title: 'Covered terrace, summer evening',
    description: 'The south-west terrace and garden in the evening sun.',
    pos: [-17.54, 3.06, 8.29],
    target: [-6.02, 1.26, 4.26],
    sunMonth: 7,
    sunHour: 19.5,
    mode: 'orbit',
    sortOrder: 130,
  },
  {
    id: 'v2-h9-aerial',
    homeId: 9,
    title: 'House 9 and the orchard from above',
    description: 'Plot, orchard, mobile home and the neighbours’ hedge.',
    pos: [-31.47, 23.86, 2.18],
    target: [-2.74, -0.14, -0.44],
    sunMonth: 6,
    sunHour: 15,
    mode: 'orbit',
    sortOrder: 140,
  },
  {
    id: 'v2-h11-arrival',
    homeId: 11,
    title: 'Arrival at the front door',
    description: 'Walk up to the entrance from the drive, eye level.',
    pos: [-23, -2.44, -60.32],
    target: [-21.23, -2.59, -50.41],
    sunMonth: 5,
    sunHour: 10,
    mode: 'walk',
    sortOrder: 210,
  },
  {
    id: 'v2-h11-salon',
    homeId: 11,
    title: 'Salon and open kitchen',
    description: 'From the salon across the kitchen island to the terrace.',
    pos: [-18.89, -2.44, -41.18],
    target: [-15.65, -2.69, -31.86],
    sunMonth: 6,
    sunHour: 15,
    mode: 'walk',
    sortOrder: 220,
  },
  {
    id: 'v2-h11-pool',
    homeId: 11,
    title: 'Pool terrace, summer evening',
    description: 'Pool, deck and colonnade in the evening sun.',
    pos: [-39.68, 0.91, -22.96],
    target: [-25.04, -3.59, -38.33],
    sunMonth: 7,
    sunHour: 19,
    mode: 'orbit',
    sortOrder: 230,
  },
  {
    id: 'v2-h11-aerial',
    homeId: 11,
    title: 'House 11 from above',
    description: 'The whole plot with driveway, shed and the big oaks.',
    pos: [-50.89, 23.91, -26.32],
    target: [-18.64, -4.09, -40.2],
    sunMonth: 6,
    sunHour: 15,
    mode: 'orbit',
    sortOrder: 240,
  },
  {
    id: 'v2-site-overview',
    homeId: null,
    title: 'Both houses from above',
    description: 'Houses 9 & 11 with plots, drives and the hamlet.',
    pos: [38, 52, 42],
    target: [-6, -2, -30],
    sunMonth: 6,
    sunHour: 14,
    mode: 'orbit',
    sortOrder: 300,
  },
  {
    id: 'v2-site-winter',
    homeId: null,
    title: 'Winter solstice shadows at noon',
    description: '21 December, 12:30: how far the low sun’s shadows reach across both plots.',
    pos: [32, 34, 18],
    target: [-10, 0, -22],
    sunMonth: 12,
    sunHour: 12.5,
    mode: 'orbit',
    sortOrder: 310,
  },
];

function seedDefaultBookmarks(db: DatabaseSync): void {
  // Idempotent: curated rows always match DEFAULT_CAMERA_BOOKMARKS. Old curated rows go;
  // views people saved themselves (is_default = 0) are never touched.
  const ids = DEFAULT_CAMERA_BOOKMARKS.map((b) => b.id);
  db.prepare(
    `DELETE FROM camera_bookmarks WHERE is_default = 1 AND id NOT IN (${ids.map(() => '?').join(', ')})`
  ).run(...ids);

  const upsert = db.prepare(`
    INSERT INTO camera_bookmarks (
      id, home_id, title, description,
      pos_x, pos_y, pos_z, target_x, target_y, target_z,
      sun_month, sun_hour, mode, sort_order, is_default, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)
    ON CONFLICT(id) DO UPDATE SET
      home_id = excluded.home_id, title = excluded.title, description = excluded.description,
      pos_x = excluded.pos_x, pos_y = excluded.pos_y, pos_z = excluded.pos_z,
      target_x = excluded.target_x, target_y = excluded.target_y, target_z = excluded.target_z,
      sun_month = excluded.sun_month, sun_hour = excluded.sun_hour, mode = excluded.mode,
      sort_order = excluded.sort_order, is_default = 1
  `);

  for (const b of DEFAULT_CAMERA_BOOKMARKS) {
    upsert.run(
      b.id,
      b.homeId,
      b.title,
      b.description,
      b.pos[0],
      b.pos[1],
      b.pos[2],
      b.target[0],
      b.target[1],
      b.target[2],
      b.sunMonth,
      b.sunHour,
      b.mode,
      b.sortOrder
    );
  }
}
