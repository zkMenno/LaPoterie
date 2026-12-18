import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

// The shop button opens /import-bridge.html as a popup from a shop page. The popup needs `window.opener`,
// which Caddy's default COOP `same-origin` would cut. Caddy only adds COOP when the app sends none.
test('import bridge page allows a cross-origin opener; other pages do not change', async (t) => {
  if (!fs.existsSync(path.join(process.cwd(), 'dist/client/import-bridge.html'))) {
    t.skip('client not built (run npm run build)');
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-bridge-test-'));
  const app = await buildApp({ dbPath: path.join(tmpDir, 'test.db'), rootDir: process.cwd() });
  try {
    const bridge = await app.inject({ method: 'GET', url: '/import-bridge.html' });
    assert.equal(bridge.statusCode, 200);
    assert.equal(bridge.headers['cross-origin-opener-policy'], 'unsafe-none');

    const home = await app.inject({ method: 'GET', url: '/' });
    assert.equal(home.statusCode, 200);
    assert.equal(home.headers['cross-origin-opener-policy'], undefined);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
