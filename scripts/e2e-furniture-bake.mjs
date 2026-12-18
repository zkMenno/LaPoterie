#!/usr/bin/env node
/**
 * Editor flow on baked furniture (Dec 2026): select → drag → deselect → delete → undo, as `menno`
 * on a LOCAL copy with the dev seed accounts. After each step it checks that the item is drawn
 * exactly once: live while selected or dragged, baked into its room otherwise. Screenshots go to
 * OUT-<step>.jpg (default /tmp/e2e).
 *
 * It changes the dev password of `menno` (forced change on first sign-in): local test databases only.
 *   npm i --no-save puppeteer-core
 *   DB_PATH=$(mktemp -d)/test.db npm start   # in another terminal
 *   node scripts/e2e-furniture-bake.mjs
 */
const { default: puppeteer } = await import('puppeteer-core');
const URL = process.env.LP_URL || 'http://localhost:3000/?perfprobe=1';
const OUT = process.env.OUT || '/tmp/e2e';
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1100,700'] });
const p = await b.newPage(); await p.setViewport({ width: 1100, height: 700 });
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
await p.evaluateOnNewDocument(() => { localStorage.setItem('lapoterie.graphicsQuality', 'high'); localStorage.setItem('lapoterie.navHelpSeen', '1'); });
const t0 = Date.now(); const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const boot = () => p.waitForFunction(() => { const el = document.getElementById('lp-boot'); return !el || el.classList.contains('lp-out'); }, { timeout: 600000, polling: 1000 });
const shot = async (n) => p.screenshot({ path: `${OUT}-${n}.jpg`, type: 'jpeg', quality: 70 });
const click = (re) => p.evaluate((src) => { const r = new RegExp(src, 'i'); const el = [...document.querySelectorAll('button')].find((x) => r.test(x.textContent || '') || r.test(x.getAttribute('aria-label') || '') || r.test(x.title || '')); el?.click(); return el ? (el.textContent || el.getAttribute('aria-label')).trim().slice(0, 40) : null; }, re.source);

await p.goto(URL, { waitUntil: 'domcontentloaded' });
const login = await p.evaluate(async () => {
  for (const password of ['lapoterie-dev-9-local', 'lapoterie-dev-9']) {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'menno', password }) });
    if (r.status === 200) return password;
  }
  return 'failed';
});
log('login ' + login);
const chg = await p.evaluate(async () => {
  const r = await fetch('/api/account/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: 'lapoterie-dev-9', newPassword: 'lapoterie-dev-9-local', confirmPassword: 'lapoterie-dev-9-local' }) });
  if (r.status !== 200) return r.status + ' ' + (await r.text()).slice(0, 120);
  return 200;
});
log('password change ' + chg);
await p.reload({ waitUntil: 'domcontentloaded' }); await boot(); log('booted');
log('picker ' + await click(/Josy & Menno/)); await sleep(6000);
// Teleport into the living room via the minimap.
const mapPoint = () => p.evaluate(() => {
  const T = window.__lpThree; const o = T.scene.getObjectByName('interior-lights-9'); o.updateWorldMatrix(true, false);
  const v = o.position.clone().set(1.2, 0, -3.0); o.localToWorld(v);
  const svg = [...document.querySelectorAll('svg[aria-label^="Interactive 2D floor plan minimap"]')].find((x) => x.getBoundingClientRect().width > 0); if (!svg) return null;
  const vb = svg.viewBox.baseVal; const r = svg.getBoundingClientRect();
  const s = Math.min(r.width / vb.width, r.height / vb.height); const ox = r.left + (r.width - vb.width * s) / 2, oy = r.top + (r.height - vb.height * s) / 2;
  return { x: ox + (v.x - vb.x) * s, y: oy + (v.z - vb.y) * s };
});
for (let i = 0; i < 4; i++) {
  await sleep(4000);
  const pt = await mapPoint(); log('teleport ' + JSON.stringify(pt)); if (!pt) continue;
  await p.mouse.click(pt.x, pt.y); await sleep(8000);
  const where = await p.evaluate(() => document.body.innerText.match(/#9 · [^\n]+/)?.[0] || '');
  log('where ' + where); if (where) break;
}
log('design ' + await click(/Design House 9/)); await sleep(4000);
await shot('0-design');

// State of one item: is it drawn live (own meshes visible) or baked (hidden source + in a merged group)?
const STATE = `(id) => {
  const T = window.__lpThree; let root = null;
  T.scene.traverse((o) => { if (o.uuid === id) root = o; });
  if (!root) return { exists: false };
  let live = 0, hidden = 0; root.traverse((o) => { if (o.isMesh && !o.userData.selBox) { o.visible ? live++ : hidden++; } });
  const v = root.position.clone(); root.getWorldPosition(v);
  return { exists: true, live, hidden, noMerge: !!root.userData.noMerge, x: +v.x.toFixed(3), z: +v.z.toFixed(3) };
}`;
// Pick a furniture item in view, near the screen centre, not occluded.
const pick = await p.evaluate(() => {
  const T = window.__lpThree; const cam = T.camera; const cands = [];
  T.scene.traverse((o) => {
    if (!o.name?.startsWith('furniture:') || o.name.includes('rug') || o.name.includes('art')) return;
    const root = o.parent?.parent; if (!root) return;
    const box = { min: null }; const c = o.position.clone(); o.updateWorldMatrix(true, true);
    // centre of the item's meshes
    let n = 0; c.set(0, 0, 0); o.traverse((m) => { if (m.isMesh) { m.geometry.computeBoundingBox(); const bc = m.geometry.boundingBox.getCenter(m.position.clone()); m.localToWorld(bc); c.add(bc); n++; } });
    if (!n) return; c.multiplyScalar(1 / n);
    const d = c.distanceTo(cam.position); const s = c.clone().project(cam);
    if (s.z > 1 || Math.abs(s.x) > 0.7 || Math.abs(s.y) > 0.7 || d > 7) return;
    cands.push({ name: o.name, root, s, d });
  });
  cands.sort((a, b) => a.d - b.d);
  const c = cands[0]; if (!c) return null;
  return { uuid: c.root.uuid, name: c.name, x: (c.s.x + 1) / 2 * innerWidth, y: (1 - c.s.y) / 2 * innerHeight, n: cands.length };
});
log('pick ' + JSON.stringify(pick));
const state = () => p.evaluate(`(${STATE})('${pick.uuid}')`);
const check = async (label, expectLive) => {
  const s = await state(); const ok = s.exists && (expectLive ? s.live > 0 && s.hidden === 0 : s.live === 0 && s.hidden > 0);
  log(`${ok ? 'OK  ' : 'FAIL'} ${label}: ${JSON.stringify(s)}`); return s;
};
await check('baked at rest', false);

await p.mouse.click(pick.x, pick.y); await sleep(2500); await shot('1-selected');
const card = await p.evaluate(() => !!document.querySelector('[aria-label*="Delete" i], button[title^="Delete"]'));
log('item card open: ' + card);
const s1 = await check('selected → live', true);

await p.mouse.move(pick.x, pick.y); await p.mouse.down(); await sleep(300);
for (let i = 1; i <= 6; i++) { await p.mouse.move(pick.x + i * 12, pick.y + i * 4); await sleep(250); }
await p.mouse.up(); await sleep(2500); await shot('2-dragged');
const s2 = await check('after drag (still selected) → live', true);
log(`moved: ${JSON.stringify({ dx: +(s2.x - s1.x).toFixed(3), dz: +(s2.z - s1.z).toFixed(3) })}`);

await p.keyboard.press('Escape'); await sleep(2500); await shot('3-deselected');
await check('deselected → baked again at new spot', false);

const sp = await p.evaluate((id) => {
  const T = window.__lpThree; let root = null; T.scene.traverse((o) => { if (o.uuid === id) root = o; });
  const c = root.position.clone().set(0, 0.45, 0); root.localToWorld(c); c.project(T.camera);
  return { x: (c.x + 1) / 2 * innerWidth, y: (1 - c.y) / 2 * innerHeight };
}, pick.uuid);
log('reselect at ' + JSON.stringify(sp));
await p.mouse.click(sp.x, sp.y); await sleep(2500);
let s = await check('reselected → live', true);
log('delete ' + await p.evaluate(() => { const el = document.querySelector('button[title^="Delete"]'); el?.click(); return !!el; }));
await sleep(1500);
log('confirm ' + await p.evaluate(() => { const bs = [...document.querySelectorAll('button')].filter((x) => /^\s*Delete\s*$/.test(x.textContent || '')); const el = bs.at(-1); el?.click(); return bs.length; })); await sleep(3000); await shot('4-deleted');
const gone = await state();
// After delete, no copy may linger in a merged group: count merged triangles before/after is indirect, so look at the picture + exists flag.
log((gone.exists ? 'FAIL' : 'OK  ') + ' deleted item gone from scene: ' + JSON.stringify(gone));
await p.keyboard.down('Control'); await p.keyboard.press('KeyZ'); await p.keyboard.up('Control'); await sleep(4000); await shot('5-undo');
log('undo: item count named ' + pick.name + ' = ' + await p.evaluate((n) => { let c = 0; window.__lpThree.scene.traverse((o) => { if (o.name === n) c++; }); return c; }, pick.name));
log('errors: ' + JSON.stringify(errs.slice(0, 6)));
await b.close();
