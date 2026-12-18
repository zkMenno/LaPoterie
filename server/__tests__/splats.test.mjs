import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-splat-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  return { app, tmpDir };
}

function buildMultipart(fields, file) {
  const boundary = '----LaPoterieSplatBoundary987654';
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
      )
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field || 'file'}"; filename="${file.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`
      )
    );
    chunks.push(file.content);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    boundary,
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function makeFakeSpz() {
  // Valid gzip-compressed payload with NGSP header inside (20+ bytes)
  const raw = Buffer.concat([Buffer.from('NGSP'), Buffer.alloc(64, 1)]);
  return zlib.gzipSync(raw);
}

function makeFakeSplat(count = 4) {
  // .splat format: 32 bytes per splat record
  const buf = Buffer.alloc(32 * count);
  for (let i = 0; i < count; i++) {
    buf.writeFloatLE(i * 0.5, i * 32 + 0); // x
    buf.writeFloatLE(1.0, i * 32 + 4); // y
    buf.writeFloatLE(0.0, i * 32 + 8); // z
    buf.writeFloatLE(0.2, i * 32 + 12); // sx
    buf.writeFloatLE(0.2, i * 32 + 16); // sy
    buf.writeFloatLE(0.2, i * 32 + 20); // sz
    buf[i * 32 + 24] = 200; // r
    buf[i * 32 + 25] = 120; // g
    buf[i * 32 + 26] = 80; // b
    buf[i * 32 + 27] = 255; // a
    buf[i * 32 + 28] = 255; // rot w
    buf[i * 32 + 29] = 128; // rot x
    buf[i * 32 + 30] = 128; // rot y
    buf[i * 32 + 31] = 128; // rot z
  }
  return buf;
}

test('Gaussian Splatting: super-admin gating, streaming .spz/.splat upload, alignment PATCH, and DELETE', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    // 1. Unauthenticated writes -> 401; public read-only list -> 200
    assert.equal((await app.inject({ method: 'GET', url: '/api/splats' })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/splats/upload' })).statusCode, 401);

    // 2. Login as Joscelyne (House 9 non-admin), Tim (House 11 non-admin), and Menno (super admin)
    const loginJoscelyne = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'joscelyne', password: 'lapoterie-dev-9' },
    });
    assert.equal(loginJoscelyne.statusCode, 200);
    assert.equal(loginJoscelyne.json().user.isSuperAdmin, false);
    const joscelyneCookie = loginJoscelyne.headers['set-cookie'];

    const loginTim = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    assert.equal(loginTim.statusCode, 200);
    assert.equal(loginTim.json().user.isSuperAdmin, false);
    const timCookie = loginTim.headers['set-cookie'];

    const loginMenno = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    assert.equal(loginMenno.statusCode, 200);
    assert.equal(loginMenno.json().user.isSuperAdmin, true);
    const mennoCookie = loginMenno.headers['set-cookie'];

    // 3. Non-super-admin accounts (fiancee & parents-in-law) get 403 on all splat write routes
    for (const cookie of [joscelyneCookie, timCookie]) {
      const mp = buildMultipart(
        { label: 'Blocked', date: '2026-10-01' },
        { filename: 'site.spz', content: makeFakeSpz() }
      );
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/api/splats/upload',
            headers: { cookie, 'content-type': mp.contentType },
            payload: mp.payload,
          })
        ).statusCode,
        403
      );
    }

    // 4. Reject invalid extension (.ply)
    const badExt = buildMultipart(
      { label: 'Raw PLY', date: '2026-10-01' },
      { filename: 'raw.ply', content: Buffer.from('ply\nformat binary_little_endian 1.0\n') }
    );
    const resBadExt = await app.inject({
      method: 'POST',
      url: '/api/splats/upload',
      headers: { cookie: mennoCookie, 'content-type': badExt.contentType },
      payload: badExt.payload,
    });
    assert.equal(resBadExt.statusCode, 400);

    // 5. Reject invalid .spz signature (not gzip / not NGSP) and verify .tmp/ cleaned up
    const badSpz = buildMultipart(
      { label: 'Fake SPZ', date: '2026-10-01' },
      { filename: 'fake.spz', content: Buffer.from('NOT_A_VALID_SPZ_FILE_1234567890') }
    );
    const resBadSpz = await app.inject({
      method: 'POST',
      url: '/api/splats/upload',
      headers: { cookie: mennoCookie, 'content-type': badSpz.contentType },
      payload: badSpz.payload,
    });
    assert.equal(resBadSpz.statusCode, 400);
    const tmpFilesAfterBad = fs.readdirSync(path.join(tmpDir, 'uploads', '.tmp'));
    assert.equal(tmpFilesAfterBad.length, 0);

    // 6. Reject invalid .splat (not multiple of 32 bytes)
    const badSplat = buildMultipart(
      { label: 'Bad Splat', date: '2026-10-01' },
      { filename: 'bad.splat', content: Buffer.alloc(50, 7) }
    );
    const resBadSplat = await app.inject({
      method: 'POST',
      url: '/api/splats/upload',
      headers: { cookie: mennoCookie, 'content-type': badSplat.contentType },
      payload: badSplat.payload,
    });
    assert.equal(resBadSplat.statusCode, 400);

    // 7. Valid .spz upload -> 201, stored in uploads/splats/ (NOT uploads/small/), .tmp/ clean
    const spzBytes = makeFakeSpz();
    const goodSpz = buildMultipart(
      { label: 'Roof Framing Orbit', date: '2026-10-12' },
      { filename: 'roof_orbit.spz', content: spzBytes }
    );
    const resSpz = await app.inject({
      method: 'POST',
      url: '/api/splats/upload',
      headers: { cookie: mennoCookie, 'content-type': goodSpz.contentType },
      payload: goodSpz.payload,
    });
    assert.equal(resSpz.statusCode, 201);
    const createdSpz = resSpz.json().splat;
    assert.equal(createdSpz.label, 'Roof Framing Orbit');
    assert.equal(createdSpz.date, '2026-10-12');
    assert.equal(createdSpz.format, 'spz');
    assert.equal(createdSpz.fileSizeBytes, spzBytes.length);

    const splatsDir = path.join(tmpDir, 'uploads', 'splats');
    assert.equal(fs.existsSync(path.join(splatsDir, `${createdSpz.id}.spz`)), true);
    assert.equal(fs.existsSync(path.join(tmpDir, 'uploads', 'small', `${createdSpz.id}.spz`)), false);
    assert.equal(fs.readdirSync(path.join(tmpDir, 'uploads', '.tmp')).length, 0);

    // 8. Stream file back as super admin and family viewer -> exact bytes
    const fileAsMenno = await app.inject({
      method: 'GET',
      url: createdSpz.url,
      headers: { cookie: mennoCookie },
    });
    assert.equal(fileAsMenno.statusCode, 200);
    assert.deepEqual(fileAsMenno.rawPayload, spzBytes);

    const fileAsJoscelyne = await app.inject({
      method: 'GET',
      url: createdSpz.url,
      headers: { cookie: joscelyneCookie },
    });
    assert.equal(fileAsJoscelyne.statusCode, 200);

    // 9. Valid .splat upload + PATCH alignment + DELETE
    const splatBytes = makeFakeSplat(6);
    const goodSplat = buildMultipart(
      { label: 'Living Room Walkaround', date: '2026-10-15' },
      { filename: 'living.splat', content: splatBytes }
    );
    const resSplat = await app.inject({
      method: 'POST',
      url: '/api/splats/upload',
      headers: { cookie: mennoCookie, 'content-type': goodSplat.contentType },
      payload: goodSplat.payload,
    });
    assert.equal(resSplat.statusCode, 201);
    const createdSplat = resSplat.json().splat;

    // PATCH alignment (3D Gizmo transform)
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/splats/${createdSplat.id}`,
      headers: { cookie: mennoCookie },
      payload: {
        align: {
          position: [12.5, 2.1, -34.2],
          rotationDeg: [0, 45.5, 0],
          scale: [1.25, 1.25, 1.25],
        },
      },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.deepEqual(patchRes.json().splat.align, {
      position: [12.5, 2.1, -34.2],
      rotationDeg: [0, 45.5, 0],
      scale: [1.25, 1.25, 1.25],
    });

    // Non-admin cannot PATCH or DELETE
    assert.equal(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/splats/${createdSplat.id}`,
          headers: { cookie: timCookie },
          payload: { label: 'Hacked' },
        })
      ).statusCode,
      403
    );
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/splats/${createdSplat.id}`,
          headers: { cookie: timCookie },
        })
      ).statusCode,
      403
    );

    // Super admin DELETE removes DB row and disk file
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/splats/${createdSplat.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(fs.existsSync(path.join(splatsDir, `${createdSplat.id}.splat`)), false);

    // List now contains only the .spz capture
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/splats',
      headers: { cookie: mennoCookie },
    });
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.json().splats.length, 1);
    assert.equal(listRes.json().splats[0].id, createdSpz.id);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
