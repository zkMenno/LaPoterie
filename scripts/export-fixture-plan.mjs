// Export the House 9 Plan Electrique v2 fixture list (src/components/ElectricalFixtures3D.tsx →
// buildHouse9ElectricalFixtures) to data/site/house9-fixtures.json. The server seeds `wall_fixtures` from that file
// and "Reset to plan" restores it. Run after changing the plan list: node scripts/export-fixture-plan.mjs
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = await build({
  stdin: {
    contents: "export { buildHouse9ElectricalFixtures } from './src/components/ElectricalFixtures3D';",
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  external: ['react', 'react/*', 'three', 'three/*'],
  logLevel: 'silent',
});
// The bundle imports react/three, so it must sit where node_modules resolves.
const file = join(mkdtempSync(join(root, 'node_modules', '.fixture-plan-')), 'bundle.mjs');
writeFileSync(file, out.outputFiles[0].text);
const { buildHouse9ElectricalFixtures } = await import(pathToFileURL(file).href);
rmSync(dirname(file), { recursive: true, force: true });

const { interior, exterior } = buildHouse9ElectricalFixtures();
const mm = (v) => Math.round(v * 1000) / 1000;
const plates = [...interior, ...exterior].map((f) => ({
  planKey: `${f.group}:${f.gang}`,
  group: f.group,
  gang: f.gang,
  type: f.type,
  x: mm(f.x),
  y: mm(f.y),
  z: mm(f.z),
  facing: f.facing,
}));
const doc = {
  source: 'Plan Electrique – Menno & Joscelyne v2 (protected-assets/overlays/house9-electrical.png)',
  generatedBy: 'scripts/export-fixture-plan.mjs from src/components/ElectricalFixtures3D.tsx',
  units: 'metres, House 9 local frame; y = plate centre above floor; facing = outward normal of the wall face',
  plates,
};
writeFileSync(join(root, 'data/site/house9-fixtures.json'), JSON.stringify(doc, null, 1) + '\n');
console.log(`house9-fixtures.json: ${plates.length} plates in ${new Set(plates.map((p) => p.group)).size} groups`);
