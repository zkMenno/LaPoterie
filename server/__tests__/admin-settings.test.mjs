import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-settings-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  return { app, tmpDir };
}

test('Super Admin AI settings: strict Menno-only access, masked secrets, live importer wiring', async () => {
  const prevEnv = {
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OPENROUTER_MODEL: process.env.OPENROUTER_MODEL,
    TRIPO_API_KEY: process.env.TRIPO_API_KEY,
    MESHY_API_KEY: process.env.MESHY_API_KEY,
    AI_3D_DAILY_CAP: process.env.AI_3D_DAILY_CAP,
  };
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_MODEL;
  delete process.env.TRIPO_API_KEY;
  delete process.env.MESHY_API_KEY;
  delete process.env.AI_3D_DAILY_CAP;

  const { app, tmpDir } = await createTestApp();
  try {
    // 1. Unauthenticated requests are rejected with 401
    const unauthGet = await app.inject({ method: 'GET', url: '/api/admin/settings' });
    assert.equal(unauthGet.statusCode, 401);
    const unauthPatch = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      payload: { tripoApiKey: 'tsk_should_fail' },
    });
    assert.equal(unauthPatch.statusCode, 401);

    // 2. Non-super-admin accounts (Joscelyne, Tim) have isSuperAdmin=false and get 403
    const loginJoscelyne = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'joscelyne', password: 'lapoterie-dev-9' },
    });
    assert.equal(loginJoscelyne.statusCode, 200);
    assert.equal(loginJoscelyne.json().user.isSuperAdmin, false);
    const joscelyneCookie = loginJoscelyne.headers['set-cookie'];

    const joscelyneGet = await app.inject({
      method: 'GET',
      url: '/api/admin/settings',
      headers: { cookie: joscelyneCookie },
    });
    assert.equal(joscelyneGet.statusCode, 403);

    const joscelynePatch = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: joscelyneCookie },
      payload: { openRouterApiKey: 'sk-or-forbidden' },
    });
    assert.equal(joscelynePatch.statusCode, 403);

    // 3. Super Admin (Menno) has isSuperAdmin=true and can read/update settings
    const loginMenno = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    assert.equal(loginMenno.statusCode, 200);
    assert.equal(loginMenno.json().user.isSuperAdmin, true);
    const mennoCookie = loginMenno.headers['set-cookie'];

    const initial = await app.inject({
      method: 'GET',
      url: '/api/admin/settings',
      headers: { cookie: mennoCookie },
    });
    assert.equal(initial.statusCode, 200);
    assert.equal(initial.headers['cache-control'], 'no-store');
    assert.equal(initial.json().settings.openRouterApiKey.configured, false);
    assert.equal(initial.json().settings.tripoApiKey.configured, false);
    assert.equal(initial.json().settings.activeAi3dProvider, null);
    assert.equal(initial.json().settings.ai3dDailyCap.value, 15);

    // 4. Save OpenRouter + Tripo keys + custom daily cap; raw secrets must NEVER be returned
    const rawOrKey = 'sk-or-v1-secret-openrouter-9876';
    const rawTripoKey = 'tsk_secret_tripo_4321';
    const saved = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: mennoCookie },
      payload: {
        openRouterApiKey: rawOrKey,
        openRouterModel: 'openai/gpt-4.1-mini',
        tripoApiKey: rawTripoKey,
        ai3dDailyCap: 25,
      },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.headers['cache-control'], 'no-store');
    assert.equal(saved.body.includes(rawOrKey), false);
    assert.equal(saved.body.includes(rawTripoKey), false);

    const s = saved.json().settings;
    assert.equal(s.openRouterApiKey.configured, true);
    assert.equal(s.openRouterApiKey.source, 'admin');
    assert.equal(s.openRouterApiKey.masked, 'sk-o••••9876');
    assert.equal(s.openRouterModel.value, 'openai/gpt-4.1-mini');
    assert.equal(s.tripoApiKey.configured, true);
    assert.equal(s.tripoApiKey.masked, 'tsk_••••4321');
    assert.equal(s.activeAi3dProvider, 'tripo');
    assert.equal(s.ai3dDailyCap.value, 25);

    // 5. Importer status immediately reflects live DB settings (for any logged-in user)
    const statusRes = await app.inject({
      method: 'GET',
      url: '/api/import/status',
      headers: { cookie: joscelyneCookie },
    });
    assert.equal(statusRes.statusCode, 200);
    assert.equal(statusRes.json().openRouterEnabled, true);
    assert.equal(statusRes.json().provider, 'tripo');
    assert.equal(statusRes.json().dailyCap, 25);
    assert.equal(statusRes.json().remainingToday, 25);

    // 6. Partial update preserves existing keys untouched
    const partial = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: mennoCookie },
      payload: { ai3dDailyCap: 10 },
    });
    assert.equal(partial.statusCode, 200);
    assert.equal(partial.json().settings.openRouterApiKey.configured, true);
    assert.equal(partial.json().settings.tripoApiKey.configured, true);
    assert.equal(partial.json().settings.ai3dDailyCap.value, 10);

    // 7. Clearing Tripo and setting Meshy switches active provider to meshy
    const switchMeshy = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: mennoCookie },
      payload: { tripoApiKey: null, meshyApiKey: 'msy_test_provider_7777' },
    });
    assert.equal(switchMeshy.statusCode, 200);
    assert.equal(switchMeshy.json().settings.tripoApiKey.configured, false);
    assert.equal(switchMeshy.json().settings.meshyApiKey.configured, true);
    assert.equal(switchMeshy.json().settings.activeAi3dProvider, 'meshy');

    const statusMeshy = await app.inject({
      method: 'GET',
      url: '/api/import/status',
      headers: { cookie: mennoCookie },
    });
    assert.equal(statusMeshy.json().provider, 'meshy');
    assert.equal(statusMeshy.json().dailyCap, 10);

    // 8. Validation rejects invalid daily cap
    const badCap = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: mennoCookie },
      payload: { ai3dDailyCap: 999 },
    });
    assert.equal(badCap.statusCode, 400);

    // 8b. OpenRouter alias slugs (with leading ~) are accepted
    const aliasSave = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: mennoCookie },
      payload: { openRouterModel: '~openai/gpt-luna-latest' },
    });
    assert.equal(aliasSave.statusCode, 200);
    assert.equal(aliasSave.json().settings.openRouterModel.value, '~openai/gpt-luna-latest');

    // 8c. /api/admin/openrouter-models enforces Super Admin only (401 / 403 / 200)
    const unauthModels = await app.inject({ method: 'GET', url: '/api/admin/openrouter-models' });
    assert.equal(unauthModels.statusCode, 401);
    const joscelyneModels = await app.inject({
      method: 'GET',
      url: '/api/admin/openrouter-models',
      headers: { cookie: joscelyneCookie },
    });
    assert.equal(joscelyneModels.statusCode, 403);
    const mennoModels = await app.inject({
      method: 'GET',
      url: '/api/admin/openrouter-models',
      headers: { cookie: mennoCookie },
    });
    assert.equal(mennoModels.statusCode, 200);
    assert.equal(Array.isArray(mennoModels.json().models), true);

    // 9. Clearing remaining keys disables OpenRouter and AI 3D
    const cleared = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: mennoCookie },
      payload: { openRouterApiKey: null, openRouterModel: null, meshyApiKey: null, ai3dDailyCap: null },
    });
    assert.equal(cleared.statusCode, 200);
    assert.equal(cleared.json().settings.openRouterApiKey.configured, false);
    assert.equal(cleared.json().settings.activeAi3dProvider, null);
    assert.equal(cleared.json().settings.ai3dDailyCap.value, 15);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('fetchOpenRouterModels normalizes pricing, deduplicates, caches, and degrades gracefully', async () => {
  const { fetchOpenRouterModels } = await import('../../dist/server/lib/settings.js');
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        data: [
          {
            id: 'openai/gpt-6-luna',
            name: 'OpenAI: GPT-6 Luna',
            context_length: 1050000,
            pricing: { prompt: '0.0000001', completion: '0.0000005' },
          },
          {
            id: 'openai/gpt-6-luna',
            name: 'Duplicate should be ignored',
            context_length: 1050000,
            pricing: { prompt: '0.0000001', completion: '0.0000005' },
          },
          {
            id: 'bad slug with spaces',
            name: 'Invalid',
          },
          {
            id: 'openrouter/free',
            name: 'Free Router',
            context_length: 200000,
            pricing: { prompt: '0', completion: '0' },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const first = await fetchOpenRouterModels({ forceRefresh: true, fetchImpl: mockFetch });
  assert.equal(first.degraded, false);
  assert.equal(first.cached, false);
  assert.equal(first.models.length, 2);
  assert.deepEqual(first.models[0], {
    id: 'openai/gpt-6-luna',
    name: 'OpenAI: GPT-6 Luna',
    promptPerM: 0.1,
    completionPerM: 0.5,
    contextLength: 1050000,
  });
  assert.equal(first.models[1].promptPerM, 0);
  assert.equal(first.models[1].completionPerM, 0);

  // Subsequent call hits 30-min cache without calling fetch again
  const second = await fetchOpenRouterModels({ fetchImpl: mockFetch });
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  // Failed refresh falls back to stale cache with degraded=true
  const failingFetch = async () => {
    throw new Error('network down');
  };
  const degraded = await fetchOpenRouterModels({ forceRefresh: true, fetchImpl: failingFetch });
  assert.equal(degraded.degraded, true);
  assert.equal(degraded.models.length, 2);
});
