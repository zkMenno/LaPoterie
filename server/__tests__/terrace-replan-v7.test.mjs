import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../../dist/server/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FLAG = 'migration.house11_terrace_replan_v7_applied';

/** Put the House 11 terrace back in its pre-v7 state: 3 sun loungers, old spots, no outdoor kitchen. */
function rewindTerrace(dbPath, { lockTable = false } = {}) {
  const db = new DatabaseSync(dbPath);
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(FLAG);
  db.exec("DELETE FROM placed_items WHERE home_id = 11 AND catalog_item_id = 'outdoor-kitchen'");
  const set = db.prepare("UPDATE placed_items SET x = ?, z = ?, rotation_y = ? WHERE home_id = 11 AND room_id = 'terrasse' AND catalog_item_id = ?");
  set.run(0.4, 5.25, 0, 'outdoor-lounge-sofa');
  set.run(0.4, 6.25, 0, 'outdoor-coffee-table');
  set.run(5.5, 6.2, 0, 'outdoor-dining-table');
  set.run(5.05, 5.38, 0, 'outdoor-chair');
  for (const x of [8.6, 9.65, 10.7]) {
    db.exec(`INSERT INTO placed_items (home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
      x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, is_locked, placed_by_id, placed_by_name, version)
      SELECT home_id, 'sun-lounger', 'Poolside Sun Lounger', category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
      ${x}, y, 6.85, 0, 72, 195, 36, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y, price_eur,
      status, notes, 0, placed_by_id, placed_by_name, 1
      FROM placed_items WHERE home_id = 11 AND catalog_item_id = 'outdoor-coffee-table' LIMIT 1`);
  }
  if (lockTable) db.exec("UPDATE placed_items SET is_locked = 1 WHERE home_id = 11 AND catalog_item_id = 'outdoor-dining-table'");
  db.close();
}

async function terrace(app) {
  const res = await app.inject({ method: 'GET', url: '/api/items?homeId=11' });
  return res.json().items.filter((i) => i.roomId === 'terrasse');
}

test('House 11 terrace re-plan v7: loungers go, kitchen arrives once, pieces move', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-terrace-v7-'));
  const dbPath = path.join(tmpDir, 'db.sqlite');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  rewindTerrace(dbPath);
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = await terrace(app);
    assert.equal(items.filter((i) => i.catalogItemId === 'sun-lounger').length, 0, 'sun loungers removed');
    const kitchens = items.filter((i) => i.catalogItemId === 'outdoor-kitchen');
    assert.equal(kitchens.length, 1, 'one outdoor kitchen');
    assert.ok(Math.abs(kitchens[0].x + 1.515) < 0.01 && Math.abs(kitchens[0].z - 5.41) < 0.01, 'kitchen in the bay corner');
    const sofa = items.find((i) => i.catalogItemId === 'outdoor-lounge-sofa');
    assert.ok(Math.abs(sofa.x - 4.475) < 0.01 && Math.abs(sofa.z - 4.845) < 0.01, 'sofa between slider and door');
    const table = items.find((i) => i.catalogItemId === 'outdoor-dining-table');
    assert.ok(Math.abs(table.x - 9.3) < 0.01, 'table at the east end');
    for (const c of items.filter((i) => i.catalogItemId === 'outdoor-chair')) assert.ok(c.x > 8.5 && c.x < 10.1, 'chairs around the table');
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    assert.equal((await terrace(app)).length, items.length, 'second restart changes nothing');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('House 11 terrace re-plan v7: a locked dining table keeps its chairs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-terrace-v7-lock-'));
  const dbPath = path.join(tmpDir, 'db.sqlite');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  rewindTerrace(dbPath, { lockTable: true });
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = await terrace(app);
    const table = items.find((i) => i.catalogItemId === 'outdoor-dining-table');
    assert.ok(Math.abs(table.x - 5.5) < 0.01, 'locked table stays');
    for (const c of items.filter((i) => i.catalogItemId === 'outdoor-chair')) assert.ok(Math.abs(c.x - 5.05) < 0.01, 'chairs stay with the locked table');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
