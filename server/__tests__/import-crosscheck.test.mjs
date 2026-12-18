import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import {
  crossCheck,
  evidenceSupports,
  normalizeForMatch,
  pageTextForExtraction,
  pickModelPair,
  verifyModelAnswer,
} from '../../dist/server/lib/productExtract.js';

process.env.NODE_ENV = 'test';

const PAGE = `Fauteuil Oslo en lin
Prix 349,00 €
Dimensions
Largeur : 78 cm
Profondeur : 82 cm
Hauteur : 91 cm
Hauteur d'assise : 44 cm
Dimensions du colis : 85 x 80 x 60 cm`;

const answer = (o) => ({
  name: 'Fauteuil Oslo',
  widthCm: null, widthEvidence: null,
  depthCm: null, depthEvidence: null,
  heightCm: null, heightEvidence: null,
  diameterCm: null, diameterEvidence: null,
  priceEur: null, priceEvidence: null,
  ...o,
});

const ai = (model, o) => verifyModelAnswer(model, answer(o), PAGE);

test('evidence: a number must be quoted from the page', () => {
  const page = normalizeForMatch(PAGE);
  assert.equal(evidenceSupports('Largeur : 78 cm', 78, page), true);
  assert.equal(evidenceSupports('Largeur : 780 mm', 78, page), false, 'quote not on page');
  assert.equal(evidenceSupports('Largeur : 78 cm', 80, page), false, 'quote does not state the value');
  assert.equal(evidenceSupports(null, 78, page), false);
});

test('verifyModelAnswer drops invented values', () => {
  const r = ai('a/x', {
    widthCm: 78, widthEvidence: 'Largeur : 78 cm',
    depthCm: 85, depthEvidence: 'Profondeur standard 85 cm', // invented
    priceEur: 349, priceEvidence: '349,00 €',
  });
  assert.equal(r.values.widthCm, 78);
  assert.equal(r.values.depthCm, null);
  assert.equal(r.rejected.depthCm, 85);
  assert.equal(r.values.priceEur, 349);
});

test('crossCheck: both models agree → confirmed; one null → ask with the found value as option', () => {
  const a = ai('anthropic/claude-haiku-5.5', {
    widthCm: 78, widthEvidence: 'Largeur : 78 cm',
    depthCm: 82, depthEvidence: 'Profondeur : 82 cm',
    heightCm: 91, heightEvidence: 'Hauteur : 91 cm',
  });
  const b = ai('openai/gpt-6.1-sol', {
    widthCm: 78, widthEvidence: 'Largeur : 78 cm',
    depthCm: 82, depthEvidence: 'Profondeur : 82 cm',
    heightCm: null,
  });
  const c = crossCheck({ shape: 'chair', isPlanar: false, pageData: {}, textHints: {}, ai: [a, b] });
  assert.equal(c.fields.widthCm.status, 'confirmed');
  assert.equal(c.fields.widthCm.source, 'ai-agree');
  assert.equal(c.fields.depthCm.value, 82);
  assert.equal(c.fields.heightCm.status, 'ask');
  assert.deepEqual(c.questions.map((q) => q.field), ['heightCm']);
  assert.deepEqual(c.questions[0].options, [91]);
  assert.match(c.questions[0].prompt, /tall/);
});

test('crossCheck: disagreement (seat height vs height) → ask with both options', () => {
  const a = ai('m/a', { heightCm: 91, heightEvidence: 'Hauteur : 91 cm' });
  const b = ai('m/b', { heightCm: 44, heightEvidence: "Hauteur d'assise : 44 cm" });
  const c = crossCheck({ shape: 'chair', isPlanar: false, pageData: {}, textHints: {}, ai: [a, b] });
  assert.equal(c.fields.heightCm.status, 'ask');
  assert.deepEqual(c.questions.find((q) => q.field === 'heightCm').options, [91, 44]);
});

test('crossCheck: one model failing never confirms', () => {
  const a = ai('m/a', { widthCm: 78, widthEvidence: 'Largeur : 78 cm' });
  const failed = { model: 'm/b', ok: false, error: 'HTTP 500', name: null, values: { widthCm: null, depthCm: null, heightCm: null, priceEur: null }, rejected: {} };
  const c = crossCheck({ shape: 'chair', isPlanar: false, pageData: {}, textHints: {}, ai: [a, failed] });
  assert.equal(c.fields.widthCm.status, 'ask');
  assert.equal(c.fields.widthCm.reason, 'one model failed');
});

test('crossCheck: official 3D model and JSON-LD win; no AI needed', () => {
  const c = crossCheck({
    shape: 'sofa', isPlanar: false,
    modelBoundsCm: { widthCm: 228.4, depthCm: 95.2, heightCm: 83 },
    pageData: { priceEur: 599 }, textHints: {}, ai: [],
  });
  assert.equal(c.questions.length, 0);
  assert.equal(c.fields.widthCm.value, 228);
  assert.equal(c.fields.priceEur.value, 599);
});

test('sanity: mm read as cm → ask, offering the cm reading', () => {
  const c = crossCheck({ shape: 'chair', isPlanar: false, pageData: { widthCm: 780, depthCm: 82, heightCm: 91 }, textHints: {}, ai: [] });
  assert.equal(c.fields.widthCm.status, 'ask');
  assert.deepEqual(c.questions[0].options.slice(0, 2), [78, 780]);
});

test('sanity: sofa with depth > width → width/depth swap question', () => {
  const c = crossCheck({ shape: 'sofa', isPlanar: false, pageData: { widthCm: 95, depthCm: 228, heightCm: 83 }, textHints: {}, ai: [] });
  assert.deepEqual(c.questions.map((q) => q.field), ['widthCm', 'depthCm']);
  assert.deepEqual(c.questions[0].options, [95, 228]);
  assert.deepEqual(c.questions[1].options, [228, 95]);
});

test('no AI key: text hints are offered, never confirmed', () => {
  const c = crossCheck({ shape: 'table', isPlanar: false, pageData: {}, textHints: { widthCm: 120, depthCm: 80, heightCm: 75 }, ai: [] });
  assert.equal(c.questions.length, 3);
  assert.deepEqual(c.questions[0].options, [120]);
});

test('pickModelPair: second model is always another vendor', () => {
  const d = { primary: 'anthropic/claude-haiku-5.5', check: 'openai/gpt-6.1-sol' };
  assert.deepEqual(pickModelPair('', d), ['anthropic/claude-haiku-5.5', 'openai/gpt-6.1-sol']);
  assert.deepEqual(pickModelPair('openai/gpt-6.1-sol', d), ['openai/gpt-6.1-sol', 'anthropic/claude-haiku-5.5']);
  assert.deepEqual(pickModelPair('anthropic/claude-sonnet-5.5', d), ['anthropic/claude-sonnet-5.5', 'openai/gpt-6.1-sol']);
  assert.deepEqual(pickModelPair('google/gemini-3.8-flash', d), ['google/gemini-3.8-flash', 'openai/gpt-6.1-sol']);
});

test('pageTextForExtraction keeps spec lines and drops scripts', () => {
  const html = `<html><head><script>var x = "Largeur : 999 cm";</script><style>.a{}</style></head><body>
    <h1>Fauteuil Oslo</h1><table><tr><th>Largeur</th><td>78&nbsp;cm</td></tr></table></body></html>`;
  const t = pageTextForExtraction(html);
  assert.match(t, /Largeur/);
  assert.match(t, /78 cm/);
  assert.doesNotMatch(t, /999/);
});

async function loginAs(app, identifier, password) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier, password } });
  assert.equal(res.statusCode, 200);
  return res.headers['set-cookie'];
}

test('route: link import cross-checks two models and asks only what is not agreed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-crosscheck-'));
  const html = `<!doctype html><html><head><title>Fauteuil Oslo en lin - Shop</title></head><body>
    <h1>Fauteuil Oslo en lin</h1><p>Prix 349,00 €</p>
    <h2>Dimensions</h2><ul><li>Largeur : 78 cm</li><li>Profondeur : 82 cm</li><li>Hauteur : 91 cm</li></ul></body></html>`;
  const pageFetch = async (url) =>
    String(url).includes('shop.example.fr')
      ? new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
      : new Response('nf', { status: 404 });

  const calls = [];
  const openRouterFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.model);
    assert.equal(body.response_format.type, 'json_schema');
    assert.match(body.messages[1].content, /Largeur : 78 cm/);
    const content = body.model.startsWith('anthropic/')
      ? answer({ widthCm: 78, widthEvidence: 'Largeur : 78 cm', depthCm: 82, depthEvidence: 'Profondeur : 82 cm', heightCm: 91, heightEvidence: 'Hauteur : 91 cm', priceEur: 349, priceEvidence: '349,00 €' })
      : answer({ widthCm: 78, widthEvidence: 'Largeur : 78 cm', depthCm: 82, depthEvidence: 'Profondeur : 82 cm', heightCm: 95, heightEvidence: 'Hauteur : 95 cm', priceEur: 349, priceEvidence: '349,00 €' });
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
  };

  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test-key-not-real';
  const app = await buildApp({
    dbPath: path.join(tmpDir, 'test.db'),
    rootDir: process.cwd(),
    safeFetchOpts: { resolveHost: async () => [{ address: '93.184.216.34', family: 4 }], fetchImpl: pageFetch },
    ai3dAdapter: null,
    openRouterFetch,
  });
  try {
    const cookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const res = await app.inject({
      method: 'POST', url: '/api/import/url', headers: { cookie },
      payload: { url: 'https://shop.example.fr/p/fauteuil-oslo' },
    });
    assert.equal(res.statusCode, 200);
    const { draft } = res.json();
    assert.deepEqual(calls.sort(), ['anthropic/claude-haiku-5.5', 'openai/gpt-6.1-sol']);
    assert.equal(draft.widthCm, 78);
    assert.equal(draft.depthCm, 82);
    assert.equal(draft.priceEur, 349);
    // Sol "read" 95 cm, which is not on the page → rejected → only Haiku has it → ask.
    assert.deepEqual(draft.checks.questions.map((q) => q.field), ['heightCm']);
    assert.ok(draft.checks.questions[0].options.includes(91));
  } finally {
    await app.close();
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;
  }
});

test('JSON-LD: IKEA priceSpecification price, accented product words get a shape', async () => {
  const { extractMetadataFromHtml, inferMountAndShape } = await import('../../dist/server/lib/importers.js');
  const ld = {
    '@type': 'Product', name: 'KALLAX Étagère - blanc 77x147 cm', width: '76.5 cm', depth: '39 cm', height: '146.5 cm',
    image: [{ '@type': 'ImageObject', height: '2000px', width: '2000px' }],
    offers: { '@type': 'Offer', priceSpecification: [{ '@type': 'UnitPriceSpecification', price: '59.99', priceCurrency: 'EUR' }] },
  };
  const m = extractMetadataFromHtml(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`, 'https://www.ikea.com/fr/fr/p/x/');
  assert.deepEqual(m.structured, { widthCm: 76.5, depthCm: 39, heightCm: 146.5, priceEur: 59.99 });
  assert.equal(inferMountAndShape('STOCKHOLM 2025 Canapé 3 places').shape, 'sofa');
  assert.equal(inferMountAndShape('Grande étagère murale').shape, 'shelf');
});

test('JSON-LD additionalProperty sizes (Leroy Merlin style), drawer sizes ignored', async () => {
  const { extractMetadataFromHtml } = await import('../../dist/server/lib/importers.js');
  const ld = {
    '@type': 'Product', name: 'Commode MALWA 120 cm 6 tiroirs Blanc',
    description: 'Commode Malwa M6 140cm avec 6 tiroirs',
    offers: { price: '236', priceCurrency: 'EUR' },
    additionalProperty: [
      { '@type': 'PropertyValue', name: 'Largeur tiroir (en cm)', value: '57' },
      { '@type': 'PropertyValue', name: 'Largeur (en cm)', value: '120' },
      { '@type': 'PropertyValue', name: 'Hauteur (en cm)', value: '77' },
      { '@type': 'PropertyValue', name: 'Profondeur (en cm)', value: '40' },
      { '@type': 'PropertyValue', name: 'Hauteur', value: '999' },
    ],
  };
  const m = extractMetadataFromHtml(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`, 'https://www.leroymerlin.fr/p/x');
  assert.deepEqual(m.structured, { widthCm: 120, depthCm: 40, heightCm: 77, priceEur: 236 });
});

test('route: shop button page import → pending draft for that user only, with official IKEA model', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-shopbutton-'));
  const { Document, NodeIO } = await import('@gltf-transform/core');
  const doc = new Document();
  const buf = doc.createBuffer();
  const corners = [];
  for (const x of [0, 0.8]) for (const y of [0, 2.02]) for (const z of [0, 0.28]) corners.push(x, y, z);
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(corners)).setBuffer(buf);
  const idx = doc.createAccessor().setType('SCALAR').setArray(new Uint16Array([0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7])).setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(idx);
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  const glb = Buffer.from(await new NodeIO().writeBinary(doc));

  const pageHtml = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'Product', name: 'BILLY Bibliothèque - blanc 80x28x202 cm', width: '80 cm', depth: '28 cm', height: '202 cm',
    offers: { priceSpecification: [{ price: '59.99', priceCurrency: 'EUR' }] },
  })}</script></head><body>BILLY</body></html>`;

  const app = await buildApp({
    dbPath: path.join(tmpDir, 'test.db'),
    rootDir: process.cwd(),
    safeFetchOpts: { resolveHost: async () => [{ address: '93.184.216.34', family: 4 }], fetchImpl: async () => new Response('nf', { status: 404 }) },
    ai3dAdapter: null,
  });
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11');

    const fd = new FormData();
    fd.append('url', 'https://www.ikea.com/fr/fr/p/billy-bibliotheque-blanc-20522046/');
    fd.append('html', new Blob([pageHtml], { type: 'text/html' }), 'page.html');
    fd.append('glb', new Blob([glb], { type: 'model/gltf-binary' }), 'model.glb');
    const req = new Request('http://local/x', { method: 'POST', body: fd });
    const payload = Buffer.from(await req.arrayBuffer());
    const headers = { 'content-type': req.headers.get('content-type') };

    const guest = await app.inject({ method: 'POST', url: '/api/import/page', headers, payload });
    assert.equal(guest.statusCode, 401);

    const sent = await app.inject({ method: 'POST', url: '/api/import/page', headers: { ...headers, cookie: menno }, payload });
    assert.equal(sent.statusCode, 201, sent.body);
    assert.equal(sent.json().questions, 0);
    assert.equal(sent.json().hasModel, true);
    assert.equal(sent.json().mayCostEur, 0, 'shop sent a 3D model → nothing to pay');

    // Another user cannot claim it
    const other = await app.inject({ method: 'GET', url: '/api/import/pending', headers: { cookie: tim } });
    assert.equal(other.statusCode, 204);

    const mine = await app.inject({ method: 'GET', url: '/api/import/pending', headers: { cookie: menno } });
    assert.equal(mine.statusCode, 200);
    const d = mine.json().draft;
    assert.equal(d.widthCm, 80);
    assert.equal(d.depthCm, 28);
    assert.equal(d.heightCm, 202);
    assert.equal(d.priceEur, 59.99);
    assert.equal(d.checks.fields.widthCm.source, '3d-model');
    assert.ok(d.modelUrl.startsWith('/uploads/small/models/'));

    // Claimed once only
    const again = await app.inject({ method: 'GET', url: '/api/import/pending', headers: { cookie: menno } });
    assert.equal(again.statusCode, 204);

    // A non-IKEA page's model is used for the shape, never for the sizes
    const fd2 = new FormData();
    fd2.append('url', 'https://www.example-shop.fr/p/buffet');
    fd2.append('html', new Blob(['<html><body><h1>Buffet</h1></body></html>'], { type: 'text/html' }), 'page.html');
    fd2.append('glb', new Blob([glb], { type: 'model/gltf-binary' }), 'model.glb');
    const req2 = new Request('http://local/x', { method: 'POST', body: fd2 });
    const sent2 = await app.inject({
      method: 'POST', url: '/api/import/page',
      headers: { 'content-type': req2.headers.get('content-type'), cookie: menno },
      payload: Buffer.from(await req2.arrayBuffer()),
    });
    assert.equal(sent2.statusCode, 201, sent2.body);
    assert.equal(sent2.json().questions, 3);
    const d2 = (await app.inject({ method: 'GET', url: '/api/import/pending', headers: { cookie: menno } })).json().draft;
    assert.ok(d2.modelUrl);
    assert.notEqual(d2.checks.fields.widthCm.source, '3d-model');
  } finally {
    await app.close();
  }
});

test('route: shop button page import says when image-to-3D may cost money (mayCostEur)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-shopcost-'));
  const startJob = async () => {
    throw new Error('must never start a paid job from /api/import/page');
  };
  const app = await buildApp({
    dbPath: path.join(tmpDir, 'test.db'),
    rootDir: process.cwd(),
    safeFetchOpts: { resolveHost: async () => [{ address: '93.184.216.34', family: 4 }], fetchImpl: async () => new Response('nf', { status: 404 }) },
    ai3dAdapter: { name: 'mock', startJob, pollJob: startJob },
  });
  // 1×1 PNG as the product photo the shop button sends
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const send = async (cookie, { withImage, url }) => {
    const fd = new FormData();
    fd.append('url', url);
    fd.append('html', new Blob(['<html><head><title>Fauteuil velours</title></head><body><h1>Fauteuil velours</h1></body></html>'], { type: 'text/html' }), 'page.html');
    if (withImage) fd.append('image', new Blob([png], { type: 'image/png' }), 'photo');
    const req = new Request('http://local/x', { method: 'POST', body: fd });
    return app.inject({
      method: 'POST', url: '/api/import/page',
      headers: { 'content-type': req.headers.get('content-type'), cookie },
      payload: Buffer.from(await req.arrayBuffer()),
    });
  };
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const paid = await send(menno, { withImage: true, url: 'https://www.example-shop.fr/p/fauteuil' });
    assert.equal(paid.statusCode, 201, paid.body);
    assert.equal(paid.json().hasModel, false);
    assert.equal(paid.json().mayCostEur, 0.5, 'no shop model + photo + provider → may cost €0.50');

    const noPhoto = await send(menno, { withImage: false, url: 'https://www.example-shop.fr/p/fauteuil-2' });
    assert.equal(noPhoto.json().mayCostEur, 0, 'no photo → image-to-3D is impossible, so no cost');
  } finally {
    await app.close();
  }
});
