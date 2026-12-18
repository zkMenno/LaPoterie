import test from 'node:test';
import assert from 'node:assert/strict';
import { createLadderState, ladderStep } from '../../src/lib/qualityLadder.ts';
import { classifyGpu, profileForTier } from '../../src/lib/perfProfile.ts';

const ctx = (over = {}) => ({
  nativeDpr: 1,
  maxDpr: 2,
  floorDpr: 1,
  slowFps: 50,
  fastFps: 58,
  allowBevels: true,
  bootDone: true,
  ...over,
});

/** Feed fps samples; apply each patch to q like setQuality does. */
function run(samples, q, c = ctx(), st = createLadderState(c.nativeDpr)) {
  for (const fps of samples) {
    const patch = ladderStep(st, q, fps, c);
    if (patch) q = { ...q, ...patch };
  }
  return { q, st };
}

const highStart = { composer: true, ao: true, bevels: false, dpr: null, locked: false };

test('fast hardware climbs: bevels, then supersampling to the ceiling', () => {
  const { q } = run(Array(40).fill(144), highStart);
  assert.equal(q.bevels, true);
  assert.equal(q.dpr, 2);
  assert.equal(q.ao, true);
});

test('nothing changes before the boot screen is gone (loading makes the first seconds slow)', () => {
  let { q } = run(Array(20).fill(144), highStart, ctx({ bootDone: false }));
  assert.equal(q.bevels, false);
  assert.equal(q.dpr, null);
  ({ q } = run(Array(20).fill(35), highStart, ctx({ bootDone: false })));
  assert.equal(q.ao, true, 'AO survives slow loading');
});

test('a steady 30 fps cap (battery saver) is not treated as slow hardware', () => {
  const { q } = run(Array(20).fill(30), highStart);
  assert.deepEqual([q.ao, q.composer, q.dpr], [true, true, null]);
});

test('a laptop slow at 1.25× and smooth at 1× settles at 1× instead of bouncing', () => {
  const c = ctx({ nativeDpr: 1.25, maxDpr: 1.25, floorDpr: 1, slowFps: 42, allowBevels: false });
  const st = createLadderState(1.25);
  let q = { composer: false, ao: false, bevels: false, dpr: null, locked: false };
  const seen = [];
  for (let i = 0; i < 60; i++) {
    const fps = (q.dpr ?? 1.25) > 1 ? 38 : 60;
    const patch = ladderStep(st, q, fps, c);
    if (patch) q = { ...q, ...patch };
    seen.push(q.dpr);
  }
  const changes = seen.filter((v, i) => i > 0 && v !== seen[i - 1]).length;
  assert.equal(q.dpr, 1);
  assert.ok(changes <= 3, `pixel ratio changed ${changes} times`);
});

test('an upgrade that makes it slow is undone at once and not retried', () => {
  // 3 fast samples → bevels on (probe); next sample slow → bevels off and blocked.
  const c = ctx({ maxDpr: 1 });
  let { q, st } = run([144, 144, 144], highStart, c);
  assert.equal(q.bevels, true);
  ({ q, st } = run([40], q, c, st));
  assert.equal(q.bevels, false);
  ({ q } = run(Array(20).fill(144), q, c, st));
  assert.equal(q.bevels, false, 'blocked for this visit');
});

test('supersampling stops one step below the level that was too slow', () => {
  // Fast until 1.5×, which proves too slow: back to 1.25× and stay there.
  const st = createLadderState(1);
  let q = { ...highStart, bevels: true };
  const c = ctx();
  const seq = [];
  for (let i = 0; i < 30; i++) seq.push(144);
  let state = { q, st };
  for (const fps of seq) {
    const tooSlow = (state.q.dpr ?? 1) >= 1.5;
    state = run([tooSlow ? 40 : 144], state.q, c, state.st);
  }
  assert.equal(state.q.dpr, 1.25);
});

test('slow hardware steps down in order: AO → bevels → composer, floor-limited', () => {
  let q = { ...highStart, bevels: true };
  const c = ctx({ maxDpr: 1 });
  const st = createLadderState(1);
  ({ q } = run([25, 25], q, c, st));
  assert.deepEqual([q.ao, q.bevels, q.composer], [false, true, true]);
  ({ q } = run([25, 25], q, c, st));
  assert.deepEqual([q.ao, q.bevels, q.composer], [false, false, true]);
  ({ q } = run([25, 25], q, c, st));
  assert.equal(q.composer, false);
  assert.equal(q.dpr, null, 'never below the floor of 1 on a laptop');
  ({ q } = run(Array(30).fill(144), q, c, st));
  assert.equal(q.ao, false, 'AO does not come back');
  assert.equal(q.composer, false, 'composer does not come back');
});

test('supersampling is dropped before ambient occlusion', () => {
  const st = createLadderState(1);
  st.dpr = 1.75;
  const { q } = run([25, 25], { ...highStart, dpr: 1.75 }, ctx(), st);
  assert.equal(q.dpr, 1.5);
  assert.equal(q.ao, true);
});

test('GPU tiers from the WebGL renderer string', () => {
  const cases = {
    'ANGLE (AMD, AMD Radeon RX 7900 XT (0x0000744C) Direct3D11 vs_5_0 ps_5_0, D3D11)': 'ultra',
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)': 'ultra',
    'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)': 'ultra',
    'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'ultra',
    'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'high',
    'Apple GPU': 'high',
    '': 'high',
    'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
    'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
    'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)': 'mid',
    'Intel(R) HD Graphics, or similar': 'mid',
  };
  for (const [renderer, tier] of Object.entries(cases)) {
    assert.equal(classifyGpu(renderer), tier, renderer);
  }
});

test('tier ceilings: only high/ultra supersample; ultra gets the big textures and shadows', () => {
  assert.equal(profileForTier('mid').maxSupersample, 1);
  assert.equal(profileForTier('low').maxSupersample, 1);
  assert.ok(profileForTier('high').maxSupersample > 1);
  const ultra = profileForTier('ultra');
  assert.equal(ultra.shadowMapSize, 4096);
  assert.equal(ultra.proceduralTextureScale, 2);
});

test('Graphics quality choice: saved per device, junk values fall back to Auto', async () => {
  const { getQualityChoice, saveQualityChoice } = await import('../../src/lib/perfProfile.ts');
  const store = new Map();
  const prev = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  });
  try {
    assert.equal(getQualityChoice(), 'auto');
    saveQualityChoice('ultra');
    assert.equal(getQualityChoice(), 'ultra');
    store.set('lapoterie.graphicsQuality', 'max-everything');
    assert.equal(getQualityChoice(), 'auto');
    saveQualityChoice('auto');
    assert.equal(store.size, 0, 'Auto removes the saved value');
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prev });
  }
});

test('Fixed High/Ultra supersample (1.25× / 1.5×) and stay within ~15 M pixels when the window grows', async () => {
  const { fixedChoiceDpr } = await import('../../src/lib/perfProfile.ts');
  const prev = globalThis.window;
  globalThis.window = { devicePixelRatio: 1 };
  try {
    assert.equal(fixedChoiceDpr('high', 2560, 1440), 1.25);
    assert.equal(fixedChoiceDpr('ultra', 2560, 1440), 1.5);
    assert.equal(fixedChoiceDpr('mid', 2560, 1440), null);
    globalThis.window = { devicePixelRatio: 2 };
    const dpr = fixedChoiceDpr('ultra', 2560, 1440); // 5K Retina: budget caps it
    assert.ok(2560 * 1440 * dpr * dpr <= 15_100_000, `dpr ${dpr} over budget`);
    assert.ok(dpr >= 2, 'never below the screen');
  } finally {
    globalThis.window = prev;
  }
});

// Fixed High/Ultra choice (Dec 2026): features stay as chosen, only the pixel ratio adapts.
const fixedUltra = { composer: true, ao: true, bevels: true, dpr: null, locked: true };
const resOnly = (over = {}) => ctx({ maxDpr: 1.5, floorDpr: 1, resolutionOnly: true, ...over });

test('fixed choice on fast hardware: supersampling climbs to the ceiling, features untouched', () => {
  const { q } = run(Array(40).fill(120), fixedUltra, resOnly());
  assert.equal(q.dpr, 1.5);
  assert.equal(q.composer, true);
  assert.equal(q.ao, true);
  assert.equal(q.bevels, true);
});

test('fixed choice on a slow integrated GPU: resolution drops to the floor, AO and composer stay', () => {
  const c = resOnly({ nativeDpr: 1.5, maxDpr: 2.25 });
  const { q } = run(Array(30).fill(35), fixedUltra, c, createLadderState(1.5));
  assert.equal(q.dpr, 1);
  assert.equal(q.ao, true);
  assert.equal(q.composer, true);
  assert.equal(q.bevels, true);
});

test('fixed choice settles below a level that was too slow (no bouncing)', () => {
  // Smooth at 1.0, slow at 1.25: climbs once, is undone, never tries 1.25 again.
  let q = { ...fixedUltra };
  const c = resOnly();
  const st = createLadderState(1);
  const seen = [];
  for (let i = 0; i < 60; i++) {
    const fps = (q.dpr ?? 1) > 1 ? 45 : 70;
    const patch = ladderStep(st, q, fps, c);
    if (patch) q = { ...q, ...patch };
    seen.push(q.dpr ?? 1);
  }
  assert.equal(seen.at(-1), 1);
  assert.ok(seen.filter((d, i) => i > 0 && d > 1 && seen[i - 1] === 1).length <= 1, 'tried 1.25 at most once');
});
