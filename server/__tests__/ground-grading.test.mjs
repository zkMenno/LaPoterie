import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import { sampleTerrainHeight } from '../lib/terrainHeight.ts';
import { buildHousePads, sampleGradedTerrainY } from '../../src/lib/groundGrading.ts';
import { needsPrivateData } from './_private-data.mjs';

test('graded ground cuts the House 9 plateau and never rises above the natural terrain', needsPrivateData, async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-grading-'));
  const app = await buildApp({ dbPath: path.join(tmpDir, 't.db'), rootDir: process.cwd() });
  try {
    const site = (await app.inject({ method: 'GET', url: '/api/site' })).json();
    const t = site.terrain;
    const pads = buildHousePads(site.houses, t);
    const h9 = site.houses.find((h) => h.id === 9);
    const pad9 = pads.find((p) => p.id === 9);
    // Inside the plateau the ground sits at finished floor - 0.24 m (or lower where the land is lower)
    const g = sampleGradedTerrainY(t, h9.placement.x, h9.placement.z, pads);
    assert.ok(g <= pad9.baseY - 0.24 + 1e-6);
    let maxCut = 0;
    for (const tr of site.siteContext.trees ?? []) {
      const raw = sampleTerrainHeight(t, tr.x, tr.z);
      const graded = sampleGradedTerrainY(t, tr.x, tr.z, pads);
      assert.ok(graded <= raw + 1e-9, `${tr.id}: grading may only cut`);
      maxCut = Math.max(maxCut, raw - graded);
    }
    // Some site trees stand in the cut zone: they must be placed on the graded ground, not the raw terrain
    assert.ok(maxCut > 0.3, 'expected trees inside the House 9 cut zone');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
