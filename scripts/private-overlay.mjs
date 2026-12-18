#!/usr/bin/env node
/**
 * Private data overlay.
 *
 * The public repo holds placeholder site data (no real location, flat terrain, no drone photos).
 * The real data lives in a private repo (`overlay/` folder). This script merges it in and takes it out.
 *
 *   node scripts/private-overlay.mjs apply  [privateRepoDir]   merge the private overlay into this checkout
 *   node scripts/private-overlay.mjs revert [privateRepoDir]   put the public placeholders back, keep other edits
 *   node scripts/private-overlay.mjs check                     fail if private data is in the working tree
 *
 * privateRepoDir defaults to $LAPOTERIE_PRIVATE, then ./.private, then ../LaPoterie-private.
 *
 * Overlay rules (paths relative to `overlay/`):
 *   - `x.private.json`              top-level keys are merged into `x.json` (private keys win).
 *   - `x.prices.private.json`       `{ _kind: 'itemPrices', houses: { [id]: [{ name, priceEur }] } }`
 *                                   sets `priceEur` on items of `x.json` with the same name.
 *   - any other file                copied over the same path.
 *
 * ALWAYS run `revert` before you commit. CI runs `check` and blocks a commit that holds private data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd = 'check', dirArg] = process.argv.slice(2);

function privateDir() {
  const candidates = [dirArg, process.env.LAPOTERIE_PRIVATE, path.join(root, '.private'), path.join(root, '../LaPoterie-private')];
  for (const c of candidates) {
    if (c && fs.existsSync(path.join(c, 'overlay'))) return path.resolve(c);
  }
  console.error('No private repo found (looked for an overlay/ folder). Pass its path as an argument.');
  process.exit(2);
}

function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : [path.relative(base, p)];
  });
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
function writeJsonLike(p, data) {
  // Keep the file's style: one-line files stay one line, others use 2-space indent.
  const prev = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  const compact = prev && !prev.trimEnd().includes('\n');
  fs.writeFileSync(p, (compact ? JSON.stringify(data) : JSON.stringify(data, null, 2)) + '\n');
}
function headJson(rel) {
  try {
    return JSON.parse(execFileSync('git', ['-C', root, 'show', `HEAD:${rel}`], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  } catch {
    return null;
  }
}
function gitTracked(rel) {
  try {
    execFileSync('git', ['-C', root, 'ls-files', '--error-unmatch', rel], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function run(mode) {
  const priv = privateDir();
  const overlay = path.join(priv, 'overlay');
  let n = 0;
  for (const rel of walk(overlay)) {
    const src = path.join(overlay, rel);
    if (rel.endsWith('.prices.private.json')) {
      const targetRel = rel.replace(/\.prices\.private\.json$/, '.json');
      const target = path.join(root, targetRel);
      const prices = readJson(src);
      const data = readJson(target);
      for (const [hid, list] of Object.entries(prices.houses ?? {})) {
        const byName = new Map(list.map((p) => [p.name, p.priceEur]));
        for (const item of data.houses?.[hid]?.items ?? []) {
          if (!byName.has(item.name)) continue;
          if (mode === 'apply') item.priceEur = byName.get(item.name);
          else delete item.priceEur;
        }
      }
      writeJsonLike(target, data);
    } else if (rel.endsWith('.private.json')) {
      const targetRel = rel.replace(/\.private\.json$/, '.json');
      const target = path.join(root, targetRel);
      const privData = readJson(src);
      const data = readJson(target);
      if (mode === 'apply') {
        Object.assign(data, privData);
      } else {
        const head = headJson(targetRel) ?? {};
        for (const k of Object.keys(privData)) {
          if (k in head) data[k] = head[k];
          else delete data[k];
        }
      }
      writeJsonLike(target, data);
    } else {
      const target = path.join(root, rel);
      if (mode === 'apply') {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(src, target);
      } else if (gitTracked(rel)) {
        execFileSync('git', ['-C', root, 'checkout', 'HEAD', '--', rel]);
      } else if (fs.existsSync(target)) {
        fs.rmSync(target);
      }
    }
    n++;
  }
  console.log(`${mode === 'apply' ? 'Applied' : 'Reverted'} ${n} overlay files from ${priv}`);
}

/** Structural guard: names the private fields, never their values. */
function check() {
  const problems = [];
  const site = (f) => readJson(path.join(root, 'data/site', f));
  const cfg = site('site_config.json');
  if (cfg.origin?.lat !== 46 || cfg.origin?.lon !== 2) problems.push('site_config.json: origin is not the placeholder (46, 2)');
  if ((cfg.droneCaptures ?? []).length) problems.push('site_config.json: droneCaptures must be empty');
  const ctx = site('site_context.json');
  for (const k of ['neighbors', 'woodlands', 'hedgerows', 'roads', 'fields', 'water', 'hamletTrees', 'radioMasts']) {
    if ((ctx[k] ?? []).length) problems.push(`site_context.json: ${k} must be empty`);
  }
  const terrain = site('terrain.json');
  if ([...terrain.heights, ...(terrain.inner?.heights ?? [])].some((h) => h !== 0)) problems.push('terrain.json: heights must all be 0');
  for (const id of [9, 11]) {
    if (site(`house${id}.json`).address !== `House ${id}`) problems.push(`house${id}.json: address must be "House ${id}"`);
  }
  const layouts = site('starter-layouts.json');
  for (const h of Object.values(layouts.houses ?? {})) {
    if ((h.items ?? []).some((i) => 'priceEur' in i)) problems.push('starter-layouts.json: no priceEur in starter items');
  }
  for (const dir of ['protected-assets/drone', 'protected-assets/overlays']) {
    const tracked = execFileSync('git', ['-C', root, 'ls-files', dir], { encoding: 'utf8' }).trim();
    if (tracked) problems.push(`${dir}: files are tracked by git`);
  }
  for (const f of ['public/boot/poster-640.jpg', 'public/boot/poster-1080.jpg']) {
    const p = path.join(root, f);
    if (fs.existsSync(p) && fs.statSync(p).size > 120_000) problems.push(`${f}: looks like the real poster (placeholder is small)`);
  }
  if (problems.length) {
    console.error('Private data found in the public tree. Run `node scripts/private-overlay.mjs revert` first.\n- ' + problems.join('\n- '));
    process.exit(1);
  }
  console.log('Public tree check passed: no private site data.');
}

if (cmd === 'apply' || cmd === 'revert') run(cmd);
else if (cmd === 'check') check();
else {
  console.error('Usage: private-overlay.mjs apply|revert|check [privateRepoDir]');
  process.exit(2);
}
