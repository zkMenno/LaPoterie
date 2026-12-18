#!/usr/bin/env node
/**
 * Measures how often each OpenRouter model returns a WRONG size on real product pages.
 * A wrong number is a failure. Returning null for a size that is not on the page is a pass.
 *
 * Usage (needs a build first: npm run build:server):
 *   OPENROUTER_API_KEY=sk-or-... node scripts/eval-import-models.mjs
 *   OPENROUTER_API_KEY=... node scripts/eval-import-models.mjs --models anthropic/claude-haiku-5.5,openai/gpt-6.1-sol
 *   ... --live        re-fetch every page instead of using the saved page text
 *
 * Cost: about 18 cases x 4 models, roughly $0.30–0.60 in total (Sol and Sonnet are most of it).
 * Writes the report to data/import-eval/last-report.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  crossCheck,
  extractWithModel,
  pageTextForExtraction,
  valuesAgree,
} from '../dist/server/lib/productExtract.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evalDir = path.join(root, 'data/import-eval');
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const apiKey = (process.env.OPENROUTER_API_KEY ?? '').trim();
if (!apiKey) {
  console.error('Set OPENROUTER_API_KEY first.');
  process.exit(1);
}
const MODELS = (argValue('--models') ??
  'anthropic/claude-haiku-5.5,openai/gpt-6.1-sol,anthropic/claude-sonnet-5.5,google/gemini-3.8-flash')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const PAIR = ['anthropic/claude-haiku-5.5', 'openai/gpt-6.1-sol'];
const live = args.includes('--live');
const FIELDS = ['widthCm', 'depthCm', 'heightCm'];

const { cases } = JSON.parse(fs.readFileSync(path.join(evalDir, 'cases.json'), 'utf8'));

async function pageTextFor(c) {
  if (!live && c.pageText) return fs.readFileSync(path.join(evalDir, c.pageText), 'utf8');
  const res = await fetch(c.url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36',
      'accept-language': 'fr-FR,fr;q=0.9',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  return pageTextForExtraction(await res.text());
}

/** 'ok' | 'wrong' | 'missed' (expected a number, got null) */
function grade(expected, got) {
  if (expected === null) return got === null ? 'ok' : 'wrong';
  if (got === null) return 'missed';
  return valuesAgree(expected, got) ? 'ok' : 'wrong';
}

function gradeCase(c, values) {
  const out = {};
  let w = values.widthCm ?? null;
  let d = values.depthCm ?? null;
  if (c.unorderedWidthDepth && w !== null && d !== null) {
    const e = [c.expected.widthCm, c.expected.depthCm];
    if (e[0] !== null && e[1] !== null && valuesAgree(e[0], d) && valuesAgree(e[1], w)) [w, d] = [d, w];
  }
  const got = { widthCm: w, depthCm: d, heightCm: values.heightCm ?? null };
  for (const f of FIELDS) out[f] = { result: grade(c.expected[f], got[f]), got: got[f], expected: c.expected[f] };
  return out;
}

const totals = Object.fromEntries([...MODELS, 'PAIR (Haiku + Sol)'].map((m) => [m, { ok: 0, wrong: 0, missed: 0, errors: 0 }]));
const details = [];

for (const c of cases) {
  let text;
  try {
    text = await pageTextFor(c);
  } catch (err) {
    console.log(`SKIP ${c.id}: ${err.message} (page blocked or moved)`);
    details.push(`| ${c.id} | page not reachable: ${err.message} | | |`);
    continue;
  }
  const results = await Promise.all(MODELS.map((m) => extractWithModel(m, text, c.url, apiKey)));
  const byModel = Object.fromEntries(results.map((r) => [r.model, r]));

  for (const r of results) {
    if (!r.ok) {
      totals[r.model].errors += 1;
      details.push(`| ${c.id} | ${r.model} | error: ${r.error} | |`);
      continue;
    }
    const g = gradeCase(c, r.values);
    for (const f of FIELDS) totals[r.model][g[f].result] += 1;
    const bad = FIELDS.filter((f) => g[f].result !== 'ok')
      .map((f) => `${f.replace('Cm', '')}: got ${g[f].got ?? 'null'}, expected ${g[f].expected ?? 'null'}`)
      .join('; ');
    if (bad) details.push(`| ${c.id} | ${r.model} | ${bad} | ${Object.keys(r.rejected).length ? `rejected (no quote): ${JSON.stringify(r.rejected)}` : ''} |`);
  }

  // The production rule: accept only when both models agree; otherwise the user is asked (null).
  if (PAIR.every((m) => byModel[m])) {
    const checks = crossCheck({
      shape: 'box', isPlanar: false, pageData: {}, textHints: {},
      ai: PAIR.map((m) => byModel[m]),
    });
    const accepted = Object.fromEntries(FIELDS.map((f) => [f, checks.fields[f].status === 'confirmed' ? checks.fields[f].value : null]));
    const g = gradeCase(c, accepted);
    for (const f of FIELDS) totals['PAIR (Haiku + Sol)'][g[f].result] += 1;
    const bad = FIELDS.filter((f) => g[f].result === 'wrong')
      .map((f) => `${f.replace('Cm', '')}: accepted ${g[f].got ?? 'null'}, expected ${g[f].expected ?? 'null'}`)
      .join('; ');
    if (bad) details.push(`| ${c.id} | PAIR | ${bad} | |`);
  }
  process.stdout.write('.');
}

const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : '–');
const lines = [
  `# Import extraction eval — ${new Date().toISOString().slice(0, 16)}Z`,
  '',
  `${cases.length} cases × 3 sizes. **Wrong** = a number that does not match the page (the failure we care about).`,
  '**Missed** = null where the page states the size (the user gets one question). Source: data/import-eval/cases.json.',
  '',
  '| Model | Wrong-number rate | Wrong | Missed | OK | Errors |',
  '|---|---|---|---|---|---|',
  ...Object.entries(totals).map(([m, t]) => {
    const n = t.ok + t.wrong + t.missed;
    return `| ${m} | **${pct(t.wrong, n)}** | ${t.wrong} | ${t.missed} | ${t.ok} | ${t.errors} |`;
  }),
  '',
  '## Details (only non-OK answers)',
  '',
  '| Case | Model | Problem | Note |',
  '|---|---|---|---|',
  ...details,
  '',
];
const report = lines.join('\n');
fs.writeFileSync(path.join(evalDir, 'last-report.md'), report);
console.log(`\n\n${report}`);
