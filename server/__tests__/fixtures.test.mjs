import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-fixtures-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  return { app, tmpDir, dbPath };
}

async function loginAs(app, identifier, password) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier, password } });
  assert.equal(res.statusCode, 200);
  return res.headers['set-cookie'];
}

const plan = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/site/house9-fixtures.json'), 'utf8')).plates;
const doubleSocket = (x, z) => [
  { type: 'socket', x, y: 0.3, z, facing: '+x' },
  { type: 'socket', x, y: 0.3, z: z + 0.086, facing: '+x' },
];

test('Wall fixtures: seeded once from Plan Electrique; guests read; editors of the house only write', async () => {
  const { app, tmpDir, dbPath } = await createTestApp();
  try {
    // Seed: House 9 equals the plan, House 11 has none. Guests may read.
    const g9 = await app.inject({ method: 'GET', url: '/api/fixtures?home=9' });
    assert.equal(g9.statusCode, 200);
    assert.equal(g9.json().fixtures.length, plan.length);
    assert.equal(g9.json().plan.length, plan.length);
    assert.ok(g9.json().fixtures.some((f) => f.type === 'tap'));
    const g11 = await app.inject({ method: 'GET', url: '/api/fixtures?home=11' });
    assert.equal(g11.json().fixtures.length, 0);
    assert.equal((await app.inject({ method: 'GET', url: '/api/fixtures?home=5' })).statusCode, 400);

    // Guests cannot write.
    const guestPost = await app.inject({ method: 'POST', url: '/api/fixtures', payload: { homeId: 9, plates: doubleSocket(-4.4, 1) } });
    assert.equal(guestPost.statusCode, 401);

    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11');
    const jos = await loginAs(app, 'joscelyne', 'lapoterie-dev-9');
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');

    // Tim (House 11) may not touch House 9; may add in his own house.
    const group9 = g9.json().fixtures[0].groupId;
    const timPut = await app.inject({
      method: 'PUT',
      url: `/api/fixtures/group/${group9}`,
      headers: { cookie: tim },
      payload: { homeId: 9, plates: doubleSocket(-4.4, 1) },
    });
    assert.equal(timPut.statusCode, 403);
    const timDel = await app.inject({ method: 'DELETE', url: `/api/fixtures/group/${group9}?home=9`, headers: { cookie: tim } });
    assert.equal(timDel.statusCode, 403);
    const timReset = await app.inject({ method: 'POST', url: '/api/fixtures/reset', headers: { cookie: tim }, payload: { homeId: 9 } });
    assert.equal(timReset.statusCode, 403);
    const timAdd = await app.inject({
      method: 'POST',
      url: '/api/fixtures',
      headers: { cookie: tim },
      payload: { homeId: 11, plates: [{ type: 'tap', x: 0, y: 0.5, z: 0, facing: '+z' }] },
    });
    assert.equal(timAdd.statusCode, 200, timAdd.body);
    assert.equal(timAdd.json().fixtures.length, 1);

    // Validation: type, facing, bounds, height, group size.
    const bad = async (plates) =>
      (await app.inject({ method: 'POST', url: '/api/fixtures', headers: { cookie: jos }, payload: { homeId: 9, plates } })).statusCode;
    assert.equal(await bad([{ type: 'toaster', x: 0, y: 0.3, z: 0, facing: '+x' }]), 400);
    assert.equal(await bad([{ type: 'socket', x: 0, y: 0.3, z: 0, facing: 'up' }]), 400);
    assert.equal(await bad([{ type: 'socket', x: 80, y: 0.3, z: 0, facing: '+x' }]), 400);
    assert.equal(await bad([{ type: 'socket', x: 0, y: 7, z: 0, facing: '+x' }]), 400);
    assert.equal(await bad([]), 400);
    // Switches/RJ45/shutters exist only as plan plates: the family cannot add new ones.
    assert.equal(await bad([{ type: 'switch', x: -4.4, y: 1.1, z: 1, facing: '+x' }]), 400);
    // A plan key already used by another group is not copied (keeps the "changed from plan" count honest).
    const taken = g9.json().fixtures.find((f) => f.type === 'socket');
    const dup = await app.inject({
      method: 'POST',
      url: '/api/fixtures',
      headers: { cookie: jos },
      payload: { homeId: 9, plates: [{ type: 'socket', x: -4.4, y: 0.3, z: 2, facing: '+x', planKey: taken.planKey }] },
    });
    assert.equal(dup.statusCode, 200);
    assert.equal(dup.json().fixtures.find((f) => f.groupId === dup.json().groupId).planKey, '');
    await app.inject({ method: 'DELETE', url: `/api/fixtures/group/${dup.json().groupId}?home=9`, headers: { cookie: jos } });
    assert.equal(await bad(Array.from({ length: 7 }, () => ({ type: 'socket', x: 0, y: 0.3, z: 0, facing: '+x' }))), 400);

    // Joscelyne (House 9) moves a plan group, adds a double socket, deletes it again.
    const first = g9.json().fixtures.filter((f) => f.groupId === group9);
    const moved = first.map((f) => ({ type: f.type, x: f.x, y: f.y + 0.1, z: f.z, facing: f.facing, planKey: f.planKey }));
    const put = await app.inject({
      method: 'PUT',
      url: `/api/fixtures/group/${group9}`,
      headers: { cookie: jos },
      payload: { homeId: 9, plates: moved },
    });
    assert.equal(put.statusCode, 200, put.body);
    const after = put.json().fixtures.filter((f) => f.groupId === group9);
    assert.equal(after.length, first.length);
    assert.ok(Math.abs(after[0].y - (first[0].y + 0.1)) < 1e-6);
    assert.equal(after[0].planKey, first[0].planKey, 'plan link survives a move');

    const add = await app.inject({ method: 'POST', url: '/api/fixtures', headers: { cookie: jos }, payload: { homeId: 9, plates: doubleSocket(-4.4, 1) } });
    assert.equal(add.statusCode, 200);
    const newGroup = add.json().groupId;
    assert.equal(add.json().fixtures.filter((f) => f.groupId === newGroup).length, 2);
    assert.ok(add.json().fixtures.filter((f) => f.groupId === newGroup).every((f) => f.planKey === ''), 'added plates are not plan plates');
    const del = await app.inject({ method: 'DELETE', url: `/api/fixtures/group/${newGroup}?home=9`, headers: { cookie: jos } });
    assert.equal(del.statusCode, 200);
    assert.equal(del.json().fixtures.length, plan.length);

    // Menno (super admin) may edit House 11 too; reset puts House 9 back to the plan.
    const mennoH11 = await app.inject({
      method: 'POST',
      url: '/api/fixtures',
      headers: { cookie: menno },
      payload: { homeId: 11, plates: [{ type: 'ext_socket', x: 0, y: 0.38, z: 0, facing: '-z' }] },
    });
    assert.equal(mennoH11.statusCode, 200);
    const reset = await app.inject({ method: 'POST', url: '/api/fixtures/reset', headers: { cookie: jos }, payload: { homeId: 9 } });
    assert.equal(reset.statusCode, 200);
    const back = reset.json().fixtures.find((f) => f.planKey === first[0].planKey);
    assert.ok(Math.abs(back.y - first[0].y) < 1e-6, 'reset restores the plan height');

    // The seed runs once: a restart keeps the family's changes.
    await app.inject({ method: 'DELETE', url: `/api/fixtures/group/${group9}?home=9`, headers: { cookie: jos } });
    await app.close();
    const again = await buildApp({ dbPath, rootDir: process.cwd() });
    const r = await again.inject({ method: 'GET', url: '/api/fixtures?home=9' });
    assert.equal(r.json().fixtures.length, plan.length - first.length);
    await again.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
