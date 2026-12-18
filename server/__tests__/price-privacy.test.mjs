import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

function cookieOf(res) {
  const list = [res.headers['set-cookie']].flat().filter(Boolean);
  const hit = list.map((c) => String(c).split(';')[0]).find((c) => c.startsWith('lp_session='));
  return hit ?? '';
}

async function login(app, identifier, password) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier, password } });
  assert.equal(res.statusCode, 200);
  return cookieOf(res);
}

test('prices are private per house: own house only, guests none', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-price-'));
  const app = await buildApp({ dbPath: path.join(tmp, 'test.db'), rootDir: process.cwd() });
  try {
    const sums = async (cookie) => {
      const res = await app.inject({ method: 'GET', url: '/api/items', headers: cookie ? { cookie } : {} });
      const items = res.json().items;
      const by = (h) => items.filter((x) => x.homeId === h);
      return {
        9: by(9).reduce((a, x) => a + x.priceEur, 0),
        11: by(11).reduce((a, x) => a + x.priceEur, 0),
        hidden9: by(9).every((x) => x.priceHidden === true),
        hidden11: by(11).every((x) => x.priceHidden === true),
      };
    };
    const menno = await sums(await login(app, 'menno', 'lapoterie-dev-9'));
    assert.ok(menno[9] > 0, 'Menno sees House 9 prices');
    assert.equal(menno[11], 0);
    assert.ok(menno.hidden11);

    const tim = await sums(await login(app, 'tim', 'lapoterie-dev-11'));
    assert.ok(tim[11] > 0, 'Tim sees House 11 prices');
    assert.equal(tim[9], 0);
    assert.ok(tim.hidden9);

    const guest = await sums('');
    assert.equal(guest[9] + guest[11], 0);
  } finally {
    await app.close();
  }
});
