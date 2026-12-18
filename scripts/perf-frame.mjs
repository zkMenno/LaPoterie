#!/usr/bin/env node
/**
 * Frame benchmark for La Poterie 3D (Dec 2026). Opens the app in headless Chrome, goes to a scene,
 * and reports per frame: render passes (target size, draws, triangles), shaded pixels, program
 * switches, JS time and frame time. Optional: per-object draw breakdown and a CPU profile.
 *
 * Setup (once, not a project dependency):  npm i --no-save puppeteer-core
 * Run against a local copy (npm run build && npm start), never production:
 *   node scripts/perf-frame.mjs <quality: auto|low|mid|high|ultra> <scene: site|h9|h11|h9in|h11in> [out.json] [width] [height]
 * Env: LP_URL (default http://localhost:3000/?perfprobe=1), CHROME (default /usr/bin/google-chrome),
 *      REC_MS (record time, default 15000), BREAKDOWN=1 (draws per object), PROFILE=<ms> (CPU profile),
 *      NIGHT=1 (22:00, lights on).
 *
 * Headless Chrome renders with SwiftShader (CPU). Frame time then scales with vertex + pixel work: a
 * proxy for GPU cost, not a laptop number. Draws, passes and shaded pixels are exact.
 * `?perfprobe=1` makes the app expose its renderer and scene (src/components/PerfProbe.tsx).
 */
import fs from 'node:fs';

let puppeteer;
try {
  puppeteer = (await import('puppeteer-core')).default;
} catch {
  console.error('Needs puppeteer-core: npm i --no-save puppeteer-core');
  process.exit(1);
}
const [quality = 'high', scene = 'site', out = '', W = '1920', H = '1080'] = process.argv.slice(2);
const URL = process.env.LP_URL || 'http://localhost:3000/?perfprobe=1';

const HOOK = `(() => {
  const P = WebGL2RenderingContext.prototype;
  const S = { frame: null, frames: [], fbSizes: new Map(), curFb: null, vp: [0,0] };
  window.__probe = S;
  const newFrame = () => ({ passes: [], programs: 0, texUploads: 0, texBytes: 0, t: performance.now() });
  const pass = () => {
    const f = S.frame; if (!f) return null;
    let p = f.passes[f.passes.length - 1];
    const key = (S.curFb ? S.curFb.__id : 'screen') + ':' + S.vp.join('x');
    if (!p || p.key !== key) { p = { key, w: S.vp[0], h: S.vp[1], draws: 0, tris: 0, clears: 0 }; f.passes.push(p); }
    return p;
  };
  let fbId = 0;
  const cf = P.createFramebuffer; P.createFramebuffer = function () { const fb = cf.call(this); fb.__id = 'fb' + (++fbId); return fb; };
  const bf = P.bindFramebuffer; P.bindFramebuffer = function (t, fb) { if (t !== this.READ_FRAMEBUFFER) S.curFb = fb; return bf.call(this, t, fb); };
  const vp = P.viewport; P.viewport = function (x, y, w, h) { S.vp = [w, h]; return vp.call(this, x, y, w, h); };
  const tri = (mode, count, inst) => (mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0) * inst;
  const wrap = (name, f) => { const o = P[name]; P[name] = function (...a) { f(a); return o.apply(this, a); }; };
  wrap('drawElements', (a) => { const p = pass(); if (p) { p.draws++; p.tris += tri(a[0], a[1], 1); } });
  wrap('drawArrays', (a) => { const p = pass(); if (p) { p.draws++; p.tris += tri(a[0], a[2], 1); } });
  wrap('drawElementsInstanced', (a) => { const p = pass(); if (p) { p.draws++; p.tris += tri(a[0], a[1], a[4]); } });
  wrap('drawArraysInstanced', (a) => { const p = pass(); if (p) { p.draws++; p.tris += tri(a[0], a[2], a[3]); } });
  wrap('clear', () => { const p = pass(); if (p) p.clears++; });
  wrap('useProgram', () => { if (S.frame) S.frame.programs++; });
  wrap('texImage2D', (a) => { if (S.frame) { S.frame.texUploads++; } });
  wrap('texSubImage2D', () => { if (S.frame) S.frame.texUploads++; });
  wrap('blitFramebuffer', (a) => { const p = pass(); if (p) p.blits = (p.blits || 0) + 1; });
  const raf = window.requestAnimationFrame.bind(window);
  // Time every rAF callback (R3F's loop is one): CPU-side frame cost incl. GL command encoding.
  window.requestAnimationFrame = (cb) => raf((t) => { const a = performance.now(); try { return cb(t); } finally { if (S.frame) S.frame.js = (S.frame.js || 0) + performance.now() - a; } });
  const tick = (t) => {
    if (S.frame && S.recording) { S.frame.dt = t - S.frame.t; S.frames.push(S.frame); }
    S.frame = newFrame(); S.frame.t = t; raf(tick);
  };
  raf(tick);
})();`;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    `--window-size=${W},${H}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  protocolTimeout: 600000,
});
const page = await browser.newPage();
await page.setViewport({ width: +W, height: +H, deviceScaleFactor: 1 });
await page.evaluateOnNewDocument(HOOK);
await page.evaluateOnNewDocument((q) => { if (q !== 'auto') localStorage.setItem('lapoterie.graphicsQuality', q); localStorage.setItem('lapoterie.navHelpSeen', '1'); }, quality);
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => logs.push('PAGEERROR ' + String(e).slice(0, 200)));
const t0 = Date.now();
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 600000 });
// Wait for the boot screen to fade.
await page.waitForFunction(() => { const el = document.getElementById('lp-boot'); return !el || el.classList.contains('lp-out'); }, { timeout: 600000, polling: 1000 });
const bootS = (Date.now() - t0) / 1000;
const log = (m) => process.stderr.write(`[${((Date.now()-t0)/1000).toFixed(0)}s] ${m}\n`);
log('boot done');

async function clickText(re) {
  const ok = await page.evaluate((src) => {
    const r = new RegExp(src, 'i');
    const b = [...document.querySelectorAll('button')].find((x) => r.test(x.textContent || '') || r.test(x.getAttribute('aria-label') || ''));
    if (b) { b.click(); return b.textContent?.trim().slice(0, 40) || b.getAttribute('aria-label'); }
    return null;
  }, re.source);
  return ok;
}
let clicked = null;
if (scene === 'h9' || scene === 'h9walk' || scene === 'h9in') clicked = await clickText(/Josy & Menno/);
else if (scene === 'h11' || scene === 'h11in') clicked = await clickText(/Tim & Chloe/);
else clicked = await clickText(/explore the full site/);
log('clicked ' + clicked);
if (process.env.NIGHT) {
  const opened = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /^\s*sun\b/i.test(x.textContent || '') || /sun/i.test(x.getAttribute('aria-label') || '') || /sun/i.test(x.title || ''));
    b?.click(); return b ? (b.textContent || b.getAttribute('aria-label') || b.title).trim().slice(0, 40) : null;
  });
  await new Promise((r) => setTimeout(r, 1500));
  const set = await page.evaluate((v) => {
    const el = document.querySelector('input[aria-label="Time of day in France"]'); if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true;
  }, Number(process.env.NIGHT_MIN || 1320));
  await page.keyboard.press('Escape');
  log('night: opened=' + opened + ' set=' + set);
}
// Walk forward into the house for h9walk (hold W).
await new Promise((r) => setTimeout(r, 8000));
if (scene === 'h9walk' || scene === 'h11') {
  await page.keyboard.down('KeyW'); await new Promise((r) => setTimeout(r, Number(process.env.WALK_MS || 6000))); await page.keyboard.up('KeyW');
}
await new Promise((r) => setTimeout(r, 6000));
if (scene === 'h9in' || scene === 'h11in') {
  const [grp, lx, lz] = scene === 'h9in' ? ['interior-lights-9', 2.0, -3.6] : ['interior-lights-11', 0.55, 1.45];
  const pt = await page.evaluate((grp, lx, lz) => {
    const T = window.__lpThree; const o = T.scene.getObjectByName(grp); o.updateWorldMatrix(true, false);
    const v = o.position.clone().set(lx, 0, lz); o.localToWorld(v);
    const svg = [...document.querySelectorAll('svg[aria-label^="Interactive 2D floor plan minimap"]')].find((x) => x.getBoundingClientRect().width > 0);
    const vb = svg.viewBox.baseVal; const r = svg.getBoundingClientRect();
    // preserveAspectRatio xMidYMid meet
    const s = Math.min(r.width / vb.width, r.height / vb.height);
    const ox = r.left + (r.width - vb.width * s) / 2, oy = r.top + (r.height - vb.height * s) / 2;
    return { x: ox + (v.x - vb.x) * s, y: oy + (v.z - vb.y) * s, wx: v.x, wz: v.z };
  }, grp, lx, lz);
  log('teleport ' + JSON.stringify(pt));
  await page.mouse.click(pt.x, pt.y);
  await new Promise((r) => setTimeout(r, 12000));
  const where = await page.evaluate(() => document.body.innerText.match(/#(9|11) · [^\n]+/)?.[0] || '');
  log('where ' + where);
}
if (process.env.PROFILE) {
  const cdp = await page.createCDPSession();
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start'); await new Promise((r) => setTimeout(r, Number(process.env.PROFILE)));
  const { profile } = await cdp.send('Profiler.stop');
  const self = new Map(); const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = profile.timeDeltas; const counts = new Map();
  profile.samples.forEach((id, i) => counts.set(id, (counts.get(id) || 0) + (dt[i] || 0)));
  let total = 0;
  for (const [id, us] of counts) { const n = byId.get(id); const cf = n.callFrame; const k = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + us); total += us; }
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 45).map(([k, us]) => `${(us / 1000).toFixed(0).padStart(6)} ms ${(100 * us / total).toFixed(1).padStart(5)}%  ${k}`);
  fs.writeFileSync(out.replace(/\.json$/, '.profile.txt'), top.join('\n'));
  log('profiled');
}
log('recording');
// Record.
await page.evaluate(() => { window.__probe.frames = []; window.__probe.recording = true; });
await new Promise((r) => setTimeout(r, Number(process.env.REC_MS || 15000)));
const res = await page.evaluate(() => { window.__probe.recording = false; return window.__probe.frames; });
log('recorded ' + res.length);
let breakdown = null;
if (process.env.BREAKDOWN) {
  breakdown = await page.evaluate(async () => {
    const T = window.__lpThree; if (!T) return 'no __lpThree';
    const counts = {}; const tris = {};
    const label = (o) => {
      const parts = []; let p = o;
      while (p && parts.length < 3) { if (p.name) parts.push(p.name); p = p.parent; }
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      return (parts.reverse().join('/') || ('?' + o.geometry?.type + ':' + (o.parent?.type||'') + ':' + (m?.color ? m.color.getHexString() : '') + (m?.map ? ':tex' : ''))) + ' [' + (o.isInstancedMesh ? 'inst ' : '') + (m?.type || '') + (m?.name ? ':' + m.name : '') + ']';
    };
    const hooked = [];
    T.scene.traverse((o) => {
      if (!o.isMesh && !o.isLine && !o.isPoints) return;
      const prev = o.onBeforeRender; const l = label(o);
      o.onBeforeRender = function (r, sc, cam, geo) {
        counts[l] = (counts[l] || 0) + 1;
        const n = geo.index ? geo.index.count : geo.attributes.position?.count || 0;
        tris[l] = (tris[l] || 0) + Math.floor(Math.min(n, geo.drawRange.count) / 3) * (o.isInstancedMesh ? o.count : 1);
        return prev.apply(this, arguments);
      };
      hooked.push([o, prev]);
    });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (const k in counts) { counts[k] = 0; tris[k] = 0; }
    await new Promise((r) => requestAnimationFrame(r));
    hooked.forEach(([o, prev]) => (o.onBeforeRender = prev));
    // Group by first path segment.
    const groups = {};
    for (const [k, v] of Object.entries(counts)) { if (!v) continue; const g = k.split('/')[0].split(' [')[0]; groups[g] ??= { draws: 0, tris: 0, kinds: 0 }; groups[g].draws += v; groups[g].tris += tris[k]; groups[g].kinds++; }
    const top = Object.entries(counts).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${v} ${k} t=${tris[k]}`);
    return { total: Object.values(counts).reduce((a, b) => a + b, 0), groups: Object.entries(groups).sort((a, b) => b[1].draws - a[1].draws).slice(0, 40).map(([g, v]) => `${v.draws} draws ${v.tris} tris (${v.kinds} kinds) ${g}`), top };
  });
}
log('breakdown done');
const shot = out ? out.replace(/\.json$/, '.jpg') : '/tmp/probe.jpg';
await page.screenshot({ path: shot, type: 'jpeg', quality: 70 });
const loc = await page.evaluate(() => document.body.innerText.match(/#(9|11) · [^\n]+/)?.[0] || '');
await browser.close();

const frames = res.slice(1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };
const per = frames.map((f) => ({
  dt: f.dt,
  draws: f.passes.reduce((s, p) => s + p.draws, 0),
  tris: f.passes.reduce((s, p) => s + p.tris, 0),
  passes: f.passes.length,
  px: f.passes.reduce((s, p) => s + (p.draws ? p.w * p.h : 0), 0),
  programs: f.programs,
  tex: f.texUploads,
  js: f.js || 0,
}));
// Pass summary from the median-ish frame (most draws).
const rep = frames.reduce((a, f) => (f.passes.length >= (a?.passes.length ?? 0) ? f : a), null);
const summary = {
  quality, scene, clicked, loc, bootS, frames: frames.length,
  medFrameMs: Math.round(med(per.map((p) => p.dt))),
  medJsMs: +med(per.map((p) => p.js)).toFixed(1),
  medDraws: med(per.map((p) => p.draws)),
  medTris: med(per.map((p) => p.tris)),
  medPasses: med(per.map((p) => p.passes)),
  medShadedMpx: +(med(per.map((p) => p.px)) / 1e6).toFixed(2),
  medPrograms: med(per.map((p) => p.programs)),
  texUploadsTotal: per.reduce((s, p) => s + p.tex, 0),
  passes: rep?.passes.map((p) => `${p.key} ${p.w}x${p.h} d=${p.draws} t=${p.tris} c=${p.clears}${p.blits ? ' b=' + p.blits : ''}`),
  errors: logs.slice(0, 8),
  breakdown,
};
console.log(JSON.stringify(summary, null, 1));
if (out) fs.writeFileSync(out, JSON.stringify(summary, null, 1));
