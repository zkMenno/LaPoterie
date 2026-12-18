import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';
import { buildApp } from '../../dist/server/index.js';
import { isBlockedIp, safeFetch, SsrfError } from '../../dist/server/lib/ssrf-fetch.js';
import { GlbValidationError, sanitizeAndOptimizeGlb } from '../../dist/server/lib/glb-pipeline.js';
import { parseIkeaKitchenList } from '../../dist/server/lib/importers.js';

process.env.NODE_ENV = 'test';

async function createValidGlbBuffer(opts = {}) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const pos = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 1.2, 0, 0, 0, 0.8, 0.6]))
    .setBuffer(buf);
  const indices = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Uint16Array([0, 1, 2]))
    .setBuffer(buf);
  const mat = doc.createMaterial('Mat').setBaseColorFactor([0.8, 0.7, 0.6, 1]);

  if (opts.largeTexture) {
    // Non-solid 1400x1400 RGB buffer (so prune() does not collapse it to a solid baseColorFactor)
    const rawPixels = Buffer.alloc(1400 * 1400 * 3);
    for (let y = 0; y < 1400; y++) {
      for (let x = 0; x < 1400; x++) {
        const idx = (y * 1400 + x) * 3;
        rawPixels[idx] = (x + y) & 0xff;
        rawPixels[idx + 1] = (x * 2) & 0xff;
        rawPixels[idx + 2] = (y * 2) & 0xff;
      }
    }
    const pngBuf = await sharp(rawPixels, { raw: { width: 1400, height: 1400, channels: 3 } })
      .png()
      .toBuffer();
    const tex = doc.createTexture('BigTex').setImage(new Uint8Array(pngBuf)).setMimeType('image/png');
    mat.setBaseColorTexture(tex);
  }

  const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(indices).setMaterial(mat);
  if (opts.largeTexture) {
    const uv = doc
      .createAccessor()
      .setType('VEC2')
      .setArray(new Float32Array([0, 0, 1, 0, 0, 1]))
      .setBuffer(buf);
    prim.setAttribute('TEXCOORD_0', uv);
  }
  const mesh = doc.createMesh('Box').addPrimitive(prim);
  const node = doc.createNode('Node').setMesh(mesh);
  doc.createScene('Scene').addChild(node);

  const io = new NodeIO();
  return io.writeBinary(doc);
}

/** IKEA-style GLB: Draco-compressed box geometry + WebP texture (what Rotera actually serves). */
async function createDracoWebpGlbBuffer() {
  const doc = new Document();
  const buf = doc.createBuffer();
  // 0.8 x 1.0 x 0.4 m box (8 corners, 12 triangles)
  const [w, h, d] = [0.8, 1.0, 0.4];
  const corners = [];
  for (const x of [0, w]) for (const y of [0, h]) for (const z of [0, d]) corners.push(x, y, z);
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(corners)).setBuffer(buf);
  const uv = doc
    .createAccessor()
    .setType('VEC2')
    .setArray(new Float32Array(Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1) & 1]).flat()))
    .setBuffer(buf);
  const faces = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const indices = doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(faces)).setBuffer(buf);

  const raw = Buffer.alloc(64 * 64 * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7) & 0xff;
  const webp = await sharp(raw, { raw: { width: 64, height: 64, channels: 3 } }).webp().toBuffer();
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const tex = doc.createTexture('Wood').setImage(new Uint8Array(webp)).setMimeType('image/webp');
  const mat = doc.createMaterial('Mat').setBaseColorTexture(tex);

  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', pos)
    .setAttribute('TEXCOORD_0', uv)
    .setIndices(indices)
    .setMaterial(mat);
  doc.createScene('Scene').addChild(doc.createNode('Node').setMesh(doc.createMesh('Box').addPrimitive(prim)));
  doc.createExtension(KHRDracoMeshCompression).setRequired(true);

  const io = new NodeIO()
    .registerExtensions([KHRDracoMeshCompression, EXTTextureWebP])
    .registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule() });
  return io.writeBinary(doc);
}

function glbExtensionsUsed(glbBytes) {
  const b = Buffer.from(glbBytes);
  const json = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
  return json.extensionsUsed ?? [];
}

function buildGlbWithJson(jsonObj) {
  const jsonStr = JSON.stringify(jsonObj);
  const padLen = (4 - (Buffer.byteLength(jsonStr) % 4)) % 4;
  const jsonBuf = Buffer.from(jsonStr + ' '.repeat(padLen), 'utf8');
  const totalLen = 12 + 8 + jsonBuf.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0); // 'glTF'
  out.writeUInt32LE(2, 4); // version 2
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonBuf.copy(out, 20);
  return out;
}

async function loginAs(app, identifier, password) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { identifier, password },
  });
  assert.equal(res.statusCode, 200);
  return res.headers['set-cookie'];
}

test('SSRF: blocks IPv4/IPv6 private, loopback, metadata, IPv4-mapped ranges & redirect bypasses', async () => {
  // Blocked IPv4
  for (const ip of [
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
  ]) {
    assert.equal(isBlockedIp(ip), true, `Expected IPv4 ${ip} to be blocked`);
  }

  // Blocked IPv6 & IPv4-mapped IPv6
  for (const ip of [
    '::',
    '::1',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.5',
    '::ffff:7f00:1',
    '64:ff9b::10.0.0.1',
  ]) {
    assert.equal(isBlockedIp(ip), true, `Expected IPv6 ${ip} to be blocked`);
  }

  // Public IPs allowed
  assert.equal(isBlockedIp('93.184.216.34'), false);
  assert.equal(isBlockedIp('2606:2800:220:1:248:1893:25c8:1946'), false);

  // Protocol & hostname blocks
  await assert.rejects(() => safeFetch('file:///etc/passwd'), SsrfError);
  await assert.rejects(() => safeFetch('http://localhost:3000/health'), SsrfError);
  await assert.rejects(() => safeFetch('http://metadata.google.internal/computeMetadata/v1/'), SsrfError);
  await assert.rejects(() => safeFetch('http://user:pass@example.com/item'), SsrfError);

  // Redirect-to-metadata bypass blocked on hop 2
  const redirectFetch = async (url) => {
    if (String(url).includes('public-shop.example')) {
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    }
    throw new Error('Should never fetch blocked redirect target');
  };

  await assert.rejects(
    () =>
      safeFetch('https://public-shop.example/product', {
        resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: redirectFetch,
      }),
    (err) => err instanceof SsrfError && err.code === 'BLOCKED_IP'
  );

  // Too many redirects (>3 hops)
  let hopCount = 0;
  await assert.rejects(
    () =>
      safeFetch('https://loop.example/0', {
        maxRedirects: 3,
        resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () =>
          new Response(null, { status: 302, headers: { location: `https://loop.example/${++hopCount}` } }),
      }),
    (err) => err instanceof SsrfError && err.code === 'TOO_MANY_REDIRECTS'
  );

  // Body size limit enforced
  await assert.rejects(
    () =>
      safeFetch('https://big.example/file', {
        maxBytes: 1024,
        resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () => new Response(Buffer.alloc(2048, 65), { status: 200 }),
      }),
    (err) => err instanceof SsrfError && err.code === 'SIZE_LIMIT'
  );
});

test('GLB sanitizer: rejects external URIs & bad magic bytes, optimizes valid .glb with oversized texture', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-glb-test-'));
  try {
    // 1. External image URI rejected
    const badImgGlb = buildGlbWithJson({
      asset: { version: '2.0' },
      images: [{ uri: 'https://evil.example/tracker.png' }],
    });
    await assert.rejects(
      () => sanitizeAndOptimizeGlb(badImgGlb, tmpDir),
      (err) => err instanceof GlbValidationError && err.code === 'EXTERNAL_URI'
    );

    // 2. External file:// buffer URI rejected
    const badBufGlb = buildGlbWithJson({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 16, uri: 'file:///etc/passwd' }],
    });
    await assert.rejects(
      () => sanitizeAndOptimizeGlb(badBufGlb, tmpDir),
      (err) => err instanceof GlbValidationError && err.code === 'EXTERNAL_URI'
    );

    // 3. Invalid magic bytes rejected
    await assert.rejects(
      () => sanitizeAndOptimizeGlb(Buffer.from('NOT A GLB FILE AT ALL 1234567890'), tmpDir),
      (err) => err instanceof GlbValidationError && err.code === 'INVALID_MAGIC'
    );

    // 3b. Decompression bombs: tiny files that declare huge decoded geometry are rejected before decode
    const meshoptBomb = buildGlbWithJson({
      asset: { version: '2.0' },
      extensionsUsed: ['EXT_meshopt_compression'],
      buffers: [{ byteLength: 16 }],
      bufferViews: [{ buffer: 0, byteLength: 16, extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 16, byteStride: 4, count: 1e8, mode: 'ATTRIBUTES' } } }],
    });
    await assert.rejects(
      () => sanitizeAndOptimizeGlb(meshoptBomb, tmpDir),
      (err) => err instanceof GlbValidationError && err.code === 'TOO_LARGE'
    );
    const dracoBomb = buildGlbWithJson({
      asset: { version: '2.0' },
      accessors: [{ count: 50_000_000, componentType: 5126, type: 'VEC3' }],
    });
    await assert.rejects(
      () => sanitizeAndOptimizeGlb(dracoBomb, tmpDir),
      (err) => err instanceof GlbValidationError && err.code === 'TOO_LARGE'
    );

    // 4. Valid .glb with 1400x1400 texture is sanitized & downscaled <= 1024px
    const validGlb = await createValidGlbBuffer({ largeTexture: true });
    const result = await sanitizeAndOptimizeGlb(validGlb, tmpDir);
    assert.ok(result.modelUrl.startsWith('/uploads/small/models/'));
    assert.equal(result.triangleCount, 1);
    assert.equal(result.texturesResized, 1);
    assert.ok(fs.existsSync(result.filePath));

    // 5. IKEA-style Draco + WebP .glb is decoded and re-written as plain glTF + JPEG/PNG
    const ikeaStyle = await createDracoWebpGlbBuffer();
    assert.deepEqual(glbExtensionsUsed(ikeaStyle).sort(), ['EXT_texture_webp', 'KHR_draco_mesh_compression']);
    const decoded = await sanitizeAndOptimizeGlb(ikeaStyle, tmpDir);
    assert.equal(decoded.triangleCount, 12);
    assert.equal(decoded.texturesResized, 1);
    assert.deepEqual(glbExtensionsUsed(fs.readFileSync(decoded.filePath)), []);
    assert.ok(Math.abs(decoded.boundsM.width - 0.8) < 0.01);
    assert.ok(Math.abs(decoded.boundsM.height - 1.0) < 0.01);
    assert.ok(Math.abs(decoded.boundsM.depth - 0.4) < 0.01);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 1C routes: IKEA URL + Quick-Paste + Bulk Kitchen + Planar Guard + AI 3D Cache & 15/day Cap', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-importer-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const sampleGlb = await createValidGlbBuffer();
  const ikeaGlb = await createDracoWebpGlbBuffer();
  const samplePng = await sharp({
    create: { width: 120, height: 120, channels: 3, background: { r: 200, g: 180, b: 150 } },
  })
    .png()
    .toBuffer();

  let aiProviderCalls = 0;
  const mockAi3d = {
    name: 'mock',
    async startJob() {
      aiProviderCalls++;
      return { providerTaskId: `mock-${aiProviderCalls}`, immediateGlbBytes: sampleGlb };
    },
    async pollJob() {
      return { status: 'succeeded', glbBytes: sampleGlb };
    },
  };

  let lackPageHits = 0;
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('blocked-french-store.fr')) {
      return new Response('<html>Cloudflare Attention Required</html>', {
        status: 403,
        headers: { 'content-type': 'text/html' },
      });
    }
    // IKEA Rotera: public resources JSON points at the real (Draco + WebP) model
    if (s === 'https://www.ikea.com/global/assets/rotera/resources/19440591.json') {
      return Response.json({
        models: [
          { url: 'https://web-api.ikea.com/dimma/assets/1.2/us-only/19440591.glb', markets: ['US'] },
          { url: 'https://web-api.ikea.com/dimma/assets/1.2/abc123/19440591.glb', markets: ['FR', 'BE'] },
        ],
      });
    }
    if (s === 'https://web-api.ikea.com/dimma/assets/1.2/abc123/19440591.glb') {
      return new Response(ikeaGlb, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    }
    // No resources JSON for these: falls back to the static "-mini.glb"
    if (
      s === 'https://web-api.ikea.com/fr/fr/rotera/static/models/40275814-mini.glb' ||
      s === 'https://web-api.ikea.com/fr/fr/rotera/static/models/00263850-mini.glb'
    ) {
      return new Response(sampleGlb, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    }
    // IKEA product with no 3D model: page works once, then IKEA bot-blocks the server
    if (s.includes('ikea.com/fr/fr/p/lack-table-basse-12345678')) {
      lackPageHits += 1;
      if (lackPageHits > 1) return new Response('<html>Access Denied (Akamai)</html>', { status: 403 });
      const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        '@type': 'Product', name: 'LACK Table basse', offers: { price: '25.00', priceCurrency: 'EUR' }, width: '90 cm', depth: '55 cm', height: '45 cm',
      })}</script></head><body>LACK</body></html>`;
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    // Retired IKEA product URL: IKEA redirects to its generic category page
    if (s.includes('ikea.com/fr/fr/p/hemnes-commode-40275814')) {
      return new Response(null, { status: 301, headers: { location: 'https://www.ikea.com/fr/fr/cat/produits-products/' } });
    }
    if (s === 'https://www.ikea.com/fr/fr/cat/produits-products/') {
      const html = '<!doctype html><html><head><title>Tous nos produits - IKEA</title><meta property="og:title" content="Tous nos produits"></head><body></body></html>';
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (s.includes('ikea.com/fr/fr/p/billy-bibliotheque-blanc-00263850')) {
      return new Response('<html>Access Denied (Akamai)</html>', { status: 403, headers: { 'content-type': 'text/html' } });
    }
    if (s.includes('ikea.com/fr/fr/p/kivik')) {
      const html = `<!doctype html><html><head>
        <script type="application/ld+json">${JSON.stringify({
          '@type': 'Product',
          name: 'KIVIK Canapé 3 places',
          brand: { name: 'IKEA' },
          offers: { price: '599.00', priceCurrency: 'EUR' },
          width: '228 cm',
          depth: '95 cm',
          height: '83 cm',
          image: 'https://www.ikea.com/fr/fr/images/kivik.png',
        })}</script>
      </head><body>KIVIK</body></html>`;
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (s.includes('ikea.com/fr/fr/images/kivik.png')) {
      return new Response(samplePng, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response('Not found', { status: 404 });
  };

  const app = await buildApp({
    dbPath,
    rootDir: process.cwd(),
    safeFetchOpts: {
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: mockFetch,
    },
    ai3dAdapter: mockAi3d,
  });

  try {
    // 1. Guest rejected (401)
    const guestRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      payload: { url: 'https://www.ikea.com/fr/fr/p/kivik-s19440591/' },
    });
    assert.equal(guestRes.statusCode, 401);

    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const josCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9, not super admin (super admin may edit any house)
    const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');

    // 2. SSRF URL rejected with 400
    const ssrfRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: mennoCookie },
      payload: { url: 'http://127.0.0.1/admin' },
    });
    assert.equal(ssrfRes.statusCode, 400);

    // 3. Bot-blocked French store gracefully returns Quick-Paste fallback
    const blockedRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: mennoCookie },
      payload: { url: 'https://www.blocked-french-store.fr/canape-lin' },
    });
    assert.equal(blockedRes.statusCode, 200);
    assert.equal(blockedRes.json().blocked, true);
    assert.equal(blockedRes.json().fallback, 'quick-paste');

    // 4. IKEA URL pulls official .glb + JSON-LD dimensions + local thumbnail, then caches
    const ikeaUrl = 'https://www.ikea.com/fr/fr/p/kivik-canape-3-places-s19440591/';
    const ikeaRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: mennoCookie },
      payload: { url: ikeaUrl },
    });
    assert.equal(ikeaRes.statusCode, 200);
    const ikeaBody = ikeaRes.json();
    assert.equal(ikeaBody.blocked, false);
    assert.equal(ikeaBody.draft.name, 'KIVIK Canapé 3 places');
    assert.equal(ikeaBody.draft.source, 'ikea-glb');
    // Official IKEA models are true scale: GLB bounds (0.8 x 1.0 x 0.4 m) win over scraped dims
    assert.equal(ikeaBody.draft.widthCm, 80);
    assert.equal(ikeaBody.draft.heightCm, 100);
    assert.equal(ikeaBody.draft.depthCm, 40);
    assert.equal(ikeaBody.draft.priceEur, 599);
    assert.ok(ikeaBody.draft.modelUrl.startsWith('/uploads/small/models/'));
    assert.ok(ikeaBody.draft.imageUrl.startsWith('/uploads/small/thumbs/'));

    // Verify local uploaded .glb is served with X-Robots-Tag: noindex
    const glbFetch = await app.inject({ method: 'GET', url: ikeaBody.draft.modelUrl });
    assert.equal(glbFetch.statusCode, 200);
    assert.equal(glbFetch.headers['content-type'], 'model/gltf-binary');
    assert.ok(String(glbFetch.headers['x-robots-tag']).includes('noindex'));

    // Second fetch hits cache
    const ikeaCached = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: mennoCookie },
      payload: { url: ikeaUrl },
    });
    assert.equal(ikeaCached.json().cached, true);

    // 4b. House 11 user pastes a bare article number: model via static -mini.glb, no page fetch
    const bareRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: timCookie },
      payload: { url: '402.758.14' },
    });
    assert.equal(bareRes.statusCode, 200);
    const bareBody = bareRes.json();
    assert.equal(bareBody.blocked, false);
    assert.equal(bareBody.draft.name, 'IKEA 402.758.14');
    assert.equal(bareBody.draft.articleNumber, '402.758.14');
    assert.ok(bareBody.draft.modelUrl.startsWith('/uploads/small/models/'));

    // 4c. Article number IKEA has no 3D model for → graceful Quick-Paste fallback
    const noModelRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: timCookie },
      payload: { url: '99999999' },
    });
    assert.equal(noModelRes.json().blocked, true);
    assert.equal(noModelRes.json().fallback, 'quick-paste');

    // 4d. Bot-blocked IKEA page still yields the model, named from the URL slug
    const slugRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: mennoCookie },
      payload: { url: 'https://www.ikea.com/fr/fr/p/billy-bibliotheque-blanc-00263850/' },
    });
    assert.equal(slugRes.json().blocked, false);
    assert.equal(slugRes.json().draft.name, 'Billy Bibliotheque Blanc');
    assert.ok(slugRes.json().draft.modelUrl.startsWith('/uploads/small/models/'));

    // 4e. IKEA redirects a retired product URL to a category page: never use that page's title
    const redirRes = await app.inject({
      method: 'POST',
      url: '/api/import/url',
      headers: { cookie: mennoCookie },
      payload: { url: 'https://www.ikea.com/fr/fr/p/hemnes-commode-40275814/' },
    });
    assert.equal(redirRes.json().blocked, false);
    assert.equal(redirRes.json().draft.name, 'Hemnes Commode');
    assert.ok(redirRes.json().draft.modelUrl.startsWith('/uploads/small/models/'));

    // 4f. IKEA product without a 3D model: a re-import while IKEA blocks us serves the cached draft
    const lackUrl = 'https://www.ikea.com/fr/fr/p/lack-table-basse-12345678/';
    const lack1 = await app.inject({ method: 'POST', url: '/api/import/url', headers: { cookie: mennoCookie }, payload: { url: lackUrl } });
    assert.equal(lack1.json().draft.name, 'LACK Table basse');
    assert.equal(lack1.json().draft.modelUrl || '', '');
    const lack2 = await app.inject({ method: 'POST', url: '/api/import/url', headers: { cookie: mennoCookie }, payload: { url: lackUrl } });
    assert.equal(lack2.json().blocked, false);
    assert.equal(lack2.json().cached, true);
    assert.equal(lack2.json().draft.name, 'LACK Table basse');
    assert.equal(lackPageHits, 1);

    // 5. Quick-Paste parses French specs & saves local thumbnail
    const dataUrl = `data:image/png;base64,${samplePng.toString('base64')}`;
    const qpRes = await app.inject({
      method: 'POST',
      url: '/api/import/quick-paste',
      headers: { cookie: mennoCookie },
      payload: {
        text: 'Canapé Lin Beige\nLargeur: 215 cm · Profondeur: 94 cm · Hauteur: 82 cm\n899,00 €',
        store: 'Maisons du Monde',
        productUrl: 'https://www.maisonsdumonde.com/FR/fr/p/canape-lin',
        imageDataUrl: dataUrl,
      },
    });
    assert.equal(qpRes.statusCode, 200);
    const qpDraft = qpRes.json().draft;
    assert.equal(qpDraft.widthCm, 215);
    assert.equal(qpDraft.depthCm, 94);
    assert.equal(qpDraft.heightCm, 82);
    assert.equal(qpDraft.priceEur, 899);
    assert.ok(qpDraft.imageUrl.startsWith('/uploads/small/thumbs/'));

    // 6. IKEA Kitchen Planner article list parsing + bulk commit + cross-house 403
    const kitchenText = [
      '102.638.50 METOD Meuble bas 60x60x80 cm 2 x 45,00 €',
      '302.054.32 MAXIMERA Tiroir moyen 60x60 cm x3 52,00 €',
      '702.655.01 EKBACKEN Plan de travail 246x63 cm 89,00 €',
    ].join('\n');
    const parsedList = parseIkeaKitchenList(kitchenText);
    assert.equal(parsedList.length, 3);
    assert.equal(parsedList[0].quantity, 2);
    assert.equal(parsedList[0].unitPriceEur, 45);
    assert.equal(parsedList[1].quantity, 3);

    const bulkParseRes = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-bulk',
      headers: { cookie: mennoCookie },
      payload: { text: kitchenText },
    });
    assert.equal(bulkParseRes.statusCode, 200);
    assert.equal(bulkParseRes.json().articleCount, 3);
    assert.equal(bulkParseRes.json().totalUnits, 6);

    // Cross-house bulk commit rejected (403)
    const crossBulk = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-bulk/commit',
      headers: { cookie: josCookie },
      payload: { homeId: 11, items: bulkParseRes.json().items, addToShoppingList: true },
    });
    assert.equal(crossBulk.statusCode, 403);

    // Own-house bulk commit succeeds (201)
    const ownBulk = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-bulk/commit',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, items: bulkParseRes.json().items, addToShoppingList: true },
    });
    assert.equal(ownBulk.statusCode, 201);
    assert.equal(ownBulk.json().catalogCreated, 3);
    assert.equal(ownBulk.json().placedCreated, 6);

    // 7. Planar item guard rejects rugs/paintings/mirrors/TVs from AI 3D
    const planarReject = await app.inject({
      method: 'POST',
      url: '/api/import/ai-3d',
      headers: { cookie: mennoCookie },
      payload: {
        name: 'Tapis berbère 200x300 cm',
        imageUrl: qpDraft.imageUrl,
        isPlanar: true,
      },
    });
    assert.equal(planarReject.statusCode, 400);
    assert.equal(planarReject.json().code, 'PLANAR_NOT_ALLOWED');

    // 8a. A paid job never starts without an explicit yes to the cost (402, nothing counted)
    const unconfirmed = await app.inject({
      method: 'POST',
      url: '/api/import/ai-3d',
      headers: { cookie: mennoCookie },
      payload: {
        name: 'Fauteuil Velours 1',
        productUrl: 'https://shop.example/chair-1',
        imageUrl: qpDraft.imageUrl,
      },
    });
    assert.equal(unconfirmed.statusCode, 402);
    assert.equal(unconfirmed.json().code, 'COST_CONFIRMATION_REQUIRED');
    assert.equal(unconfirmed.json().costEur, 0.5);
    assert.equal(unconfirmed.json().quota.usedToday, 0, 'refused job is not counted');

    // 8. AI 3D URL caching + global 15 jobs/day spend cap across all users
    const firstAi = await app.inject({
      method: 'POST',
      url: '/api/import/ai-3d',
      headers: { cookie: mennoCookie },
      payload: {
        name: 'Fauteuil Velours 1',
        productUrl: 'https://shop.example/chair-1',
        confirmCost: true,
        imageUrl: qpDraft.imageUrl,
      },
    });
    assert.equal(firstAi.statusCode, 202);
    assert.equal(firstAi.json().cached, false);
    assert.equal(firstAi.json().job.status, 'succeeded');
    assert.ok(firstAi.json().job.modelUrl.startsWith('/uploads/small/models/'));
    assert.equal(firstAi.json().quota.usedToday, 1);

    // Same URL requested by Tim (House 11) -> cache hit ($0, quota stays 1!)
    const cachedAi = await app.inject({
      method: 'POST',
      url: '/api/import/ai-3d',
      headers: { cookie: timCookie },
      payload: {
        name: 'Fauteuil Velours 1',
        productUrl: 'https://shop.example/chair-1',
        imageUrl: qpDraft.imageUrl,
      },
    });
    assert.equal(cachedAi.statusCode, 200);
    assert.equal(cachedAi.json().cached, true);
    assert.equal(cachedAi.json().quota.usedToday, 1);

    // Exhaust remaining 14 jobs of the 15/day global cap (alternating Menno & Tim)
    for (let i = 2; i <= 15; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/import/ai-3d',
        headers: { cookie: i % 2 === 0 ? timCookie : mennoCookie },
        payload: {
          name: `Chair ${i}`,
          productUrl: `https://shop.example/chair-${i}`,
          confirmCost: true,
          imageUrl: qpDraft.imageUrl,
        },
      });
      assert.equal(r.statusCode, 202, `Expected job #${i} to succeed`);
    }

    // 16th distinct job hits global daily cap -> 429 Too Many Requests!
    const capHit = await app.inject({
      method: 'POST',
      url: '/api/import/ai-3d',
      headers: { cookie: mennoCookie },
      payload: {
        name: 'Chair 16 Over Cap',
        productUrl: 'https://shop.example/chair-16',
        imageUrl: qpDraft.imageUrl,
      },
    });
    assert.equal(capHit.statusCode, 429);
    assert.equal(capHit.json().code, 'DAILY_CAP_REACHED');
    assert.equal(capHit.json().quota.usedToday, 15);
    assert.equal(capHit.json().quota.remainingToday, 0);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
