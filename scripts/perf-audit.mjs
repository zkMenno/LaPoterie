#!/usr/bin/env node
/**
 * LaPoterie Performance, Asset, Bundle & Server Memory Audit (Post-Wave-5)
 *
 * Measures:
 * 1. Architectural .glb triangle counts, vertex counts, file sizes, and embedded textures
 * 2. Protected drone & overlay image dimensions + estimated WebGL GPU VRAM footprint
 * 3. 550m Hamlet 3D context & multi-resolution terrain datasets (raw/gzip payload & geometry counts)
 * 4. Built Vite client bundle sizes (raw & gzip, initial vs lazy chunks, Wave 5 lazy chunk verification)
 * 5. Fastify server RSS / heap memory at idle and under concurrent Wave 5 load (vs 512 MB Hetzner cap)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { buildApp } from '../dist/server/index.js';

const ROOT = process.cwd();
const HETZNER_RAM_LIMIT_MB = 512;

const WAVE5_REQUIRED_LAZY_CHUNKS = [
  'GardenStudioPanel',
  'FinishStudioPanel',
  'ScenariosPanel',
  'PrintExportModal',
];

const WAVE5_TRACKED_LAZY_CHUNKS = [
  ...WAVE5_REQUIRED_LAZY_CHUNKS,
  'ForcePasswordChangeModal',
];

function fmtKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function fmtMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function auditGlbs() {
  const modelsDir = path.join(ROOT, 'protected-assets/models');
  const io = new NodeIO();
  const files = fs.readdirSync(modelsDir).filter((f) => f.endsWith('.glb')).sort();
  const results = [];

  for (const file of files) {
    const full = path.join(modelsDir, file);
    const stat = fs.statSync(full);
    const doc = await io.read(full);

    let triangles = 0;
    let vertices = 0;
    let primitives = 0;
    const meshes = doc.getRoot().listMeshes();
    for (const mesh of meshes) {
      for (const prim of mesh.listPrimitives()) {
        primitives++;
        const pos = prim.getAttribute('POSITION');
        const idx = prim.getIndices();
        if (pos) vertices += pos.getCount();
        const count = idx ? idx.getCount() : pos ? pos.getCount() : 0;
        const mode = prim.getMode();
        if (mode === 4) triangles += Math.floor(count / 3);
        else if (mode === 5 || mode === 6) triangles += Math.max(0, count - 2);
      }
    }

    const textures = [];
    let texVramBytes = 0;
    for (const tex of doc.getRoot().listTextures()) {
      const img = tex.getImage();
      if (!img) continue;
      const meta = await sharp(Buffer.from(img)).metadata();
      const w = meta.width ?? 0;
      const h = meta.height ?? 0;
      // RGBA8 + ~33% mipmap chain
      const vram = Math.round(w * h * 4 * 1.33);
      texVramBytes += vram;
      textures.push({
        name: tex.getName() || '(unnamed)',
        mime: tex.getMimeType(),
        width: w,
        height: h,
        encodedBytes: img.byteLength,
        vramBytes: vram,
      });
    }

    results.push({
      file,
      sizeBytes: stat.size,
      meshes: meshes.length,
      primitives,
      vertices,
      triangles,
      textures,
      texVramBytes,
    });
  }
  return results;
}

async function auditStaticTextures() {
  const dirs = ['protected-assets/drone', 'protected-assets/overlays'];
  const results = [];
  for (const relDir of dirs) {
    const absDir = path.join(ROOT, relDir);
    if (!fs.existsSync(absDir)) continue;
    for (const file of fs.readdirSync(absDir).sort()) {
      if (!/\.(jpg|jpeg|png|webp)$/i.test(file)) continue;
      const full = path.join(absDir, file);
      const stat = fs.statSync(full);
      const meta = await sharp(full).metadata();
      const w = meta.width ?? 0;
      const h = meta.height ?? 0;
      const vramBytes = Math.round(w * h * 4 * 1.33); // RGBA + mipmaps
      results.push({
        file: `${relDir}/${file}`,
        sizeBytes: stat.size,
        width: w,
        height: h,
        vramBytes,
      });
    }
  }
  return results;
}

function auditHamletAssets() {
  const dataFiles = [
    'data/site/site_context.json',
    'data/site/terrain.json',
    'data/site/site_config.json',
    'data/site/house9.json',
    'data/site/house11.json',
    'data/site/starter-layouts.json',
    'data/catalog/starter-library.json',
    'data/catalog/garden-library.json',
  ];

  const files = [];
  const parsedByPath = {};

  for (const relPath of dataFiles) {
    const full = path.join(ROOT, relPath);
    if (!fs.existsSync(full)) continue;
    const buf = fs.readFileSync(full);
    const gz = zlib.gzipSync(buf, { level: 9 });
    files.push({
      file: relPath,
      rawBytes: buf.byteLength,
      gzipBytes: gz.byteLength,
    });
    parsedByPath[relPath] = JSON.parse(buf.toString('utf8'));
  }

  const sc = parsedByPath['data/site/site_context.json'] ?? {};
  const terrain = parsedByPath['data/site/terrain.json'] ?? {};
  const gardenCatalog = parsedByPath['data/catalog/garden-library.json'] ?? [];
  const starterLayouts = parsedByPath['data/site/starter-layouts.json'] ?? {};

  const outerCols = Number(terrain.cols ?? 0);
  const outerRows = Number(terrain.rows ?? 0);
  const innerCols = Number(terrain.inner?.cols ?? 0);
  const innerRows = Number(terrain.inner?.rows ?? 0);

  const outerTerrainTris = outerCols > 1 && outerRows > 1 ? (outerCols - 1) * (outerRows - 1) * 2 : 0;
  const innerTerrainTris = innerCols > 1 && innerRows > 1 ? (innerCols - 1) * (innerRows - 1) * 2 : 0;

  // Estimate /api/site combined JSON payload size (siteConfig + terrain + siteContext + houses)
  const sitePayloadObj = {
    siteConfig: parsedByPath['data/site/site_config.json'] ?? null,
    terrain,
    siteContext: sc,
    houses: [parsedByPath['data/site/house9.json'] ?? null, parsedByPath['data/site/house11.json'] ?? null],
  };
  const sitePayloadBuf = Buffer.from(JSON.stringify(sitePayloadObj), 'utf8');
  const sitePayloadGz = zlib.gzipSync(sitePayloadBuf, { level: 9 });

  return {
    files,
    hamlet: {
      radiusM: Number(sc.radiusM ?? 0),
      neighbors: Array.isArray(sc.neighbors) ? sc.neighbors.length : 0,
      woodlands: Array.isArray(sc.woodlands) ? sc.woodlands.length : 0,
      hedgerows: Array.isArray(sc.hedgerows) ? sc.hedgerows.length : 0,
      roads: Array.isArray(sc.roads) ? sc.roads.length : 0,
      fields: Array.isArray(sc.fields) ? sc.fields.length : 0,
      water: Array.isArray(sc.water) ? sc.water.length : 0,
      trees: Array.isArray(sc.trees) ? sc.trees.length : 0,
      hedges: Array.isArray(sc.hedges) ? sc.hedges.length : 0,
      driveways: Array.isArray(sc.driveways) ? sc.driveways.length : 0,
    },
    terrain: {
      outerGrid: `${outerCols}x${outerRows}`,
      outerStepM: Number(terrain.step ?? 0),
      outerSpanM:
        typeof terrain.minX === 'number' && typeof terrain.maxX === 'number'
          ? terrain.maxX - terrain.minX
          : 0,
      outerTriangles: outerTerrainTris,
      innerGrid: innerCols && innerRows ? `${innerCols}x${innerRows}` : 'none',
      innerStepM: Number(terrain.inner?.step ?? 0),
      innerTriangles: innerTerrainTris,
      totalTerrainTriangles: outerTerrainTris + innerTerrainTris,
    },
    wave5Catalogs: {
      gardenCatalogItems: Array.isArray(gardenCatalog) ? gardenCatalog.length : 0,
      house9StarterItems: Array.isArray(starterLayouts?.houses?.['9']?.items)
        ? starterLayouts.houses['9'].items.length
        : 0,
      house11StarterItems: Array.isArray(starterLayouts?.houses?.['11']?.items)
        ? starterLayouts.houses['11'].items.length
        : 0,
    },
    apiSitePayload: {
      rawBytes: sitePayloadBuf.byteLength,
      gzipBytes: sitePayloadGz.byteLength,
    },
  };
}

function auditBundles() {
  const assetsDir = path.join(ROOT, 'dist/client/assets');
  const indexHtmlPath = path.join(ROOT, 'dist/client/index.html');
  const indexHtml = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';

  if (!fs.existsSync(assetsDir)) {
    throw new Error('dist/client/assets not found — run `npm run build` first');
  }

  const files = fs.readdirSync(assetsDir).sort();
  const chunks = [];
  for (const file of files) {
    const full = path.join(assetsDir, file);
    const buf = fs.readFileSync(full);
    const gz = zlib.gzipSync(buf, { level: 9 });
    const isInitial = indexHtml.includes(file);
    const wave5Match = WAVE5_TRACKED_LAZY_CHUNKS.find((prefix) => file.startsWith(`${prefix}-`) && file.endsWith('.js'));
    chunks.push({
      file,
      kind: file.endsWith('.css') ? 'css' : file.endsWith('.js') ? 'js' : 'other',
      isInitial,
      wave5Chunk: wave5Match ?? null,
      rawBytes: buf.byteLength,
      gzipBytes: gz.byteLength,
    });
  }

  const wave5LazyStatus = WAVE5_TRACKED_LAZY_CHUNKS.map((name) => {
    const match = chunks.find((c) => c.wave5Chunk === name);
    return {
      name,
      required: WAVE5_REQUIRED_LAZY_CHUNKS.includes(name),
      found: Boolean(match),
      isLazy: Boolean(match && !match.isInitial),
      file: match?.file ?? null,
      rawBytes: match?.rawBytes ?? 0,
      gzipBytes: match?.gzipBytes ?? 0,
    };
  });

  return { chunks, wave5LazyStatus };
}

async function auditServerMemory() {
  process.env.NODE_ENV = 'test';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-perf-'));
  const dbPath = path.join(tmpDir, 'perf.db');
  const app = await buildApp({ dbPath, rootDir: ROOT });

  const sampleMem = () => {
    const m = process.memoryUsage();
    return {
      rssMb: Number((m.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMb: Number((m.heapUsed / (1024 * 1024)).toFixed(2)),
      heapTotalMb: Number((m.heapTotal / (1024 * 1024)).toFixed(2)),
      externalMb: Number((m.external / (1024 * 1024)).toFixed(2)),
    };
  };

  try {
    const idle = sampleMem();

    // Authenticate once so we can also exercise authenticated read/write endpoints
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    const setCookie = loginRes.headers['set-cookie'];
    const cookie = Array.isArray(setCookie) ? setCookie[0].split(';')[0] : String(setCookie).split(';')[0];

    // Seed 25 extra placed items + Wave 5 finishes, garden items, and a design scenario
    for (let i = 0; i < 25; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/items',
        headers: { cookie },
        payload: {
          homeId: 9,
          name: `Perf Item ${i}`,
          mountType: 'floor',
          x: (i % 7) - 3,
          y: 0.04,
          z: Math.floor(i / 7) - 2,
          widthCm: 120,
          depthCm: 80,
          heightCm: 75,
          priceEur: 250,
        },
      });
    }

    await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie },
      payload: {
        homeId: 9,
        entries: [
          { roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-oak-herringbone' },
          { roomId: 'piece-de-vie', surface: 'accent_wall', finishId: 'wall-terracotta-clay' },
        ],
      },
    });

    await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie },
      payload: { homeId: 9, catalogId: 'olive-tree', label: 'Perf Olive', x: 10, z: -4 },
    });

    await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie },
      payload: { homeId: 9, name: 'Perf Snapshot A' },
    });

    // Hammer with 280 requests in 20 concurrent waves of 14 (including all Wave 5 endpoints)
    const endpoints = [
      { method: 'GET', url: '/api/site' },
      { method: 'GET', url: '/api/catalog' },
      { method: 'GET', url: '/api/items' },
      { method: 'GET', url: '/api/scenarios' },
      { method: 'GET', url: '/api/finishes' },
      { method: 'GET', url: '/api/garden' },
      { method: 'GET', url: '/api/bookmarks' },
      { method: 'GET', url: '/api/drone' },
      { method: 'GET', url: '/api/splats' },
      { method: 'GET', url: '/api/auth/me', headers: { cookie } },
      { method: 'GET', url: '/api/admin/system-health', headers: { cookie } },
      { method: 'GET', url: '/protected/models/house9.glb' },
      { method: 'GET', url: '/protected/models/house11.glb' },
      { method: 'GET', url: '/health' },
    ];

    let peakRssMb = idle.rssMb;
    const t0 = performance.now();
    let totalRequests = 0;

    for (let wave = 0; wave < 20; wave++) {
      const batch = endpoints.map((ep) => app.inject(ep));
      const responses = await Promise.all(batch);
      for (const r of responses) {
        if (r.statusCode !== 200) {
          throw new Error(`Unexpected status ${r.statusCode} during load test`);
        }
        totalRequests++;
      }
      const cur = sampleMem();
      if (cur.rssMb > peakRssMb) peakRssMb = cur.rssMb;
    }

    const durationMs = Math.round(performance.now() - t0);
    const postLoad = sampleMem();

    return {
      idle,
      postLoad,
      peakRssMb,
      hetznerLimitMb: HETZNER_RAM_LIMIT_MB,
      headroomMb: Number((HETZNER_RAM_LIMIT_MB - peakRssMb).toFixed(2)),
      endpointCount: endpoints.length,
      totalRequests,
      durationMs,
      reqPerSec: Math.round((totalRequests / durationMs) * 1000),
    };
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  console.log('=== LaPoterie Performance & Resource Audit (Post-Wave-5) ===\n');

  const glbs = await auditGlbs();
  console.log('1. 3D Architectural Models (.glb):');
  for (const g of glbs) {
    console.log(
      `   - ${g.file}: ${fmtKb(g.sizeBytes)} | ${g.triangles.toLocaleString()} tris | ${g.vertices.toLocaleString()} verts | ${g.meshes} meshes (${g.primitives} prims) | ${g.textures.length} embedded textures`
    );
  }

  const textures = await auditStaticTextures();
  let totalTexVram = 0;
  console.log('\n2. Protected Drone & 2D Overlay Textures (estimated GPU VRAM w/ mipmaps):');
  for (const t of textures) {
    totalTexVram += t.vramBytes;
    console.log(
      `   - ${t.file}: ${t.width}x${t.height} | disk ${fmtKb(t.sizeBytes)} | GPU VRAM ~${fmtMb(t.vramBytes)}`
    );
  }
  console.log(`   Total static texture VRAM (if all loaded simultaneously): ~${fmtMb(totalTexVram)}`);

  const hamletAudit = auditHamletAssets();
  console.log('\n3. 550m Hamlet 3D Context, Terrain & Wave 5 Catalog Assets:');
  for (const f of hamletAudit.files) {
    console.log(`   - ${f.file}: ${fmtKb(f.rawBytes)} (gzip ${fmtKb(f.gzipBytes)})`);
  }
  console.log(
    `   Hamlet radius: ${hamletAudit.hamlet.radiusM}m | ${hamletAudit.hamlet.neighbors} neighbors, ${hamletAudit.hamlet.woodlands} woodlands, ${hamletAudit.hamlet.hedgerows} hedgerows, ${hamletAudit.hamlet.roads} roads, ${hamletAudit.hamlet.fields} fields, ${hamletAudit.hamlet.water} water bodies, ${hamletAudit.hamlet.trees} trees`
  );
  console.log(
    `   Terrain mesh: outer ${hamletAudit.terrain.outerGrid} (${hamletAudit.terrain.outerSpanM}m @ ${hamletAudit.terrain.outerStepM}m step, ${hamletAudit.terrain.outerTriangles.toLocaleString()} tris) + inner ${hamletAudit.terrain.innerGrid} (@ ${hamletAudit.terrain.innerStepM}m step, ${hamletAudit.terrain.innerTriangles.toLocaleString()} tris) = ${hamletAudit.terrain.totalTerrainTriangles.toLocaleString()} tris`
  );
  console.log(
    `   /api/site combined JSON: ${fmtKb(hamletAudit.apiSitePayload.rawBytes)} (gzip ${fmtKb(hamletAudit.apiSitePayload.gzipBytes)})`
  );
  console.log(
    `   Wave 5 catalogs: ${hamletAudit.wave5Catalogs.gardenCatalogItems} garden items | Starter layouts: House #9 (${hamletAudit.wave5Catalogs.house9StarterItems} items), House #11 (${hamletAudit.wave5Catalogs.house11StarterItems} items)`
  );

  const { chunks: bundles, wave5LazyStatus } = auditBundles();
  const initialJs = bundles.filter((b) => b.kind === 'js' && b.isInitial);
  const lazyJs = bundles.filter((b) => b.kind === 'js' && !b.isInitial);
  const initialCss = bundles.filter((b) => b.kind === 'css' && b.isInitial);

  const sumRaw = (arr) => arr.reduce((s, x) => s + x.rawBytes, 0);
  const sumGz = (arr) => arr.reduce((s, x) => s + x.gzipBytes, 0);

  console.log('\n4. Client Bundle Sizes (dist/client/assets):');
  for (const b of bundles) {
    const tag = b.isInitial ? 'INITIAL' : b.wave5Chunk ? 'LAZY W5' : 'LAZY   ';
    console.log(
      `   - [${tag}] ${b.file}: ${fmtKb(b.rawBytes)} (gzip ${fmtKb(b.gzipBytes)})`
    );
  }
  console.log(
    `   Initial JS total: ${fmtKb(sumRaw(initialJs))} (gzip ${fmtKb(sumGz(initialJs))})`
  );
  console.log(
    `   Lazy JS total:    ${fmtKb(sumRaw(lazyJs))} (gzip ${fmtKb(sumGz(lazyJs))})`
  );
  console.log(
    `   Initial CSS:      ${fmtKb(sumRaw(initialCss))} (gzip ${fmtKb(sumGz(initialCss))})`
  );

  console.log('\n   Wave 5 Lazy Chunk Verification:');
  let missingWave5Lazy = [];
  for (const w of wave5LazyStatus) {
    const status = w.found && w.isLazy ? 'OK (LAZY)' : w.found ? 'WARN (INITIAL!)' : 'MISSING';
    console.log(
      `   - ${w.name.padEnd(25)} ${status.padEnd(16)} ${w.file ? `${fmtKb(w.rawBytes)} (gzip ${fmtKb(w.gzipBytes)})` : '-'}`
    );
    if (w.required && (!w.found || !w.isLazy)) {
      missingWave5Lazy.push(w.name);
    }
  }

  const mem = await auditServerMemory();
  console.log(
    `\n5. Server Memory Under Load (${mem.totalRequests} concurrent requests across ${mem.endpointCount} endpoints):`
  );
  console.log(`   - Idle RSS:       ${mem.idle.rssMb} MB (heapUsed ${mem.idle.heapUsedMb} MB)`);
  console.log(`   - Post-load RSS:  ${mem.postLoad.rssMb} MB (heapUsed ${mem.postLoad.heapUsedMb} MB)`);
  console.log(`   - Peak RSS:       ${mem.peakRssMb} MB / ${mem.hetznerLimitMb} MB Hetzner cap (${mem.headroomMb} MB headroom)`);
  console.log(`   - Throughput:     ${mem.totalRequests} reqs in ${mem.durationMs} ms (~${mem.reqPerSec} req/s)`);

  if (process.argv.includes('--json')) {
    console.log(
      '\nJSON_SUMMARY=' +
        JSON.stringify({ glbs, textures, hamletAudit, bundles, wave5LazyStatus, mem })
    );
  }

  if (missingWave5Lazy.length > 0) {
    console.error(
      `\nFAIL: Required Wave 5 lazy chunks missing or bundled eagerly: ${missingWave5Lazy.join(', ')}`
    );
    process.exit(1);
  }

  if (mem.peakRssMb > HETZNER_RAM_LIMIT_MB * 0.75) {
    console.error(`\nFAIL: Peak RSS (${mem.peakRssMb} MB) exceeded 75% of 512 MB cap!`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
