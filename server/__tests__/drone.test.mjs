import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { buildApp } from '../../dist/server/index.js';
import { needsPrivateData } from './_private-data.mjs';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-drone-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const app = await buildApp({ dbPath, rootDir: process.cwd(), uploadsDir });
  return { app, tmpDir, uploadsDir };
}

function buildMultipart(fields, file) {
  const boundary = '----LaPoterieTestBoundary7MA4YWxkTrZu0gW';
  const chunks = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
      )
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`
      )
    );
    chunks.push(file.buffer);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

test('Drone timeline: seeding, admin-only upload, magic-byte check, resize, alignment PATCH & DELETE', needsPrivateData, async () => {
  const { app, tmpDir, uploadsDir } = await createTestApp();
  try {
    // 1. Public GET /api/drone & /api/site return seeded captures in chronological order
    const listRes = await app.inject({ method: 'GET', url: '/api/drone' });
    assert.equal(listRes.statusCode, 200);
    const seeded = listRes.json().captures;
    assert.equal(seeded.length, 4);
    assert.deepEqual(
      seeded.map((c) => c.id),
      ['2024-08', '2025-02', '2026-07', '2026-07-clean']
    );
    assert.equal(seeded[0].isSeeded, true);

    const siteRes = await app.inject({ method: 'GET', url: '/api/site' });
    assert.equal(siteRes.statusCode, 200);
    assert.equal(siteRes.json().siteConfig.droneCaptures.length, 4);

    // Login as Menno (admin) and Tim (non-admin)
    const loginMenno = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    assert.equal(loginMenno.statusCode, 200);
    const mennoCookie = loginMenno.headers['set-cookie'];

    const loginTim = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    assert.equal(loginTim.statusCode, 200);
    const timCookie = loginTim.headers['set-cookie'];

    // Generate a valid 2400x1800 PNG (larger than 2048px to test downscaling)
    const validPng = await sharp({
      create: {
        width: 2400,
        height: 1800,
        channels: 3,
        background: { r: 85, g: 140, b: 95 },
      },
    })
      .png()
      .toBuffer();

    // 2. Unauthenticated upload -> 401
    const anonMp = buildMultipart(
      { date: '2026-09-10', label: 'Sept 2026 — Foundations' },
      { filename: 'drone.png', contentType: 'image/png', buffer: validPng }
    );
    const anonUpload = await app.inject({
      method: 'POST',
      url: '/api/drone',
      headers: { 'content-type': anonMp.contentType },
      payload: anonMp.payload,
    });
    assert.equal(anonUpload.statusCode, 401);

    // 3. Non-admin upload / PATCH / DELETE -> 403
    const timMp = buildMultipart(
      { date: '2026-09-10', label: 'Sept 2026 — Foundations' },
      { filename: 'drone.png', contentType: 'image/png', buffer: validPng }
    );
    const timUpload = await app.inject({
      method: 'POST',
      url: '/api/drone',
      headers: { cookie: timCookie, 'content-type': timMp.contentType },
      payload: timMp.payload,
    });
    assert.equal(timUpload.statusCode, 403);

    const timPatch = await app.inject({
      method: 'PATCH',
      url: '/api/drone/2026-07',
      headers: { cookie: timCookie },
      payload: { align: { x: 10 } },
    });
    assert.equal(timPatch.statusCode, 403);

    const timDelete = await app.inject({
      method: 'DELETE',
      url: '/api/drone/2026-07',
      headers: { cookie: timCookie },
    });
    assert.equal(timDelete.statusCode, 403);

    // 4. Invalid magic bytes (e.g. HTML spoofed as .jpg) -> 400 and no leftover files
    const fakeMp = buildMultipart(
      { date: '2026-09-10', label: 'Spoofed file' },
      {
        filename: 'evil.jpg',
        contentType: 'image/jpeg',
        buffer: Buffer.from('<html><body>not a jpeg</body></html>'),
      }
    );
    const badMagicRes = await app.inject({
      method: 'POST',
      url: '/api/drone',
      headers: { cookie: mennoCookie, 'content-type': fakeMp.contentType },
      payload: fakeMp.payload,
    });
    assert.equal(badMagicRes.statusCode, 400);
    assert.match(badMagicRes.json().error, /JPEG and PNG/i);
    assert.equal(fs.readdirSync(path.join(uploadsDir, '.tmp')).length, 0);
    assert.equal(fs.readdirSync(path.join(uploadsDir, 'small', 'drone')).length, 0);

    // 5. Valid admin upload -> 201, resized to <=2048px JPEG in small/drone/, .tmp/ clean
    const validMp = buildMultipart(
      { date: '2026-09-15', label: 'Sep 2026 — Foundations poured' },
      { filename: 'DJI_0042.png', contentType: 'image/png', buffer: validPng }
    );
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/drone',
      headers: { cookie: mennoCookie, 'content-type': validMp.contentType },
      payload: validMp.payload,
    });
    assert.equal(uploadRes.statusCode, 201);
    const created = uploadRes.json().capture;
    assert.equal(created.date, '2026-09-15');
    assert.equal(created.label, 'Sep 2026 — Foundations poured');
    assert.equal(created.isSeeded, false);
    assert.match(created.url, /^\/api\/drone\/files\/.+\.jpg$/);

    // Verify .tmp is empty and saved JPEG is <= 2048px
    assert.equal(fs.readdirSync(path.join(uploadsDir, '.tmp')).length, 0);
    const savedFiles = fs.readdirSync(path.join(uploadsDir, 'small', 'drone'));
    assert.equal(savedFiles.length, 1);
    const savedMeta = await sharp(
      path.join(uploadsDir, 'small', 'drone', savedFiles[0])
    ).metadata();
    assert.equal(savedMeta.format, 'jpeg');
    assert.equal(savedMeta.width, 2048);
    assert.equal(savedMeta.height, 1536);

    // Verify uploaded file is served and appears on timeline
    const imgRes = await app.inject({ method: 'GET', url: created.url });
    assert.equal(imgRes.statusCode, 200);
    assert.equal(imgRes.headers['content-type'], 'image/jpeg');

    const afterUpload = await app.inject({ method: 'GET', url: '/api/drone' });
    assert.equal(afterUpload.statusCode, 200);
    assert.equal(afterUpload.json().captures.length, 5);
    assert.equal(afterUpload.json().captures[4].id, created.id);

    // 6. Admin PATCH updates alignment & label
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/drone/${created.id}`,
      headers: { cookie: mennoCookie },
      payload: {
        label: 'Sep 2026 — Foundations & Slab',
        align: { x: -5.5, z: -27.25, widthM: 202.0, heightM: 151.5, rotationDeg: -6.25 },
      },
    });
    assert.equal(patchRes.statusCode, 200);
    const patched = patchRes.json().capture;
    assert.equal(patched.label, 'Sep 2026 — Foundations & Slab');
    assert.equal(patched.align.x, -5.5);
    assert.equal(patched.align.z, -27.25);
    assert.equal(patched.align.widthM, 202.0);
    assert.equal(patched.align.heightM, 151.5);
    assert.equal(patched.align.rotationDeg, -6.25);

    // 7. Seeded capture cannot be deleted -> 400
    const delSeeded = await app.inject({
      method: 'DELETE',
      url: '/api/drone/2024-08',
      headers: { cookie: mennoCookie },
    });
    assert.equal(delSeeded.statusCode, 400);

    // 8. Uploaded capture can be deleted -> 200, file removed from disk
    const delUploaded = await app.inject({
      method: 'DELETE',
      url: `/api/drone/${created.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delUploaded.statusCode, 200);
    assert.equal(fs.readdirSync(path.join(uploadsDir, 'small', 'drone')).length, 0);

    const goneImg = await app.inject({ method: 'GET', url: created.url });
    assert.equal(goneImg.statusCode, 404);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
