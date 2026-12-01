// Checks the built package (dist/), as a user would load it: ESM import and CommonJS require.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import * as source from '../src/index.js';
import { sendJson, TEST_API_KEY, withServer } from './server.js';

const require = createRequire(import.meta.url);
const root = new URL('../../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as Record<string, unknown>;

test('VERSION and User-Agent match package.json', () => {
  assert.equal(source.VERSION, pkg['version']);
  assert.equal(source.USER_AGENT, `tornado-sdk-typescript/${String(pkg['version'])}`);
});

test('the ESM and CommonJS builds expose the same API', async () => {
  const esm = (await import(new URL('dist/esm/index.js', root).href)) as Record<string, unknown>;
  const cjs = require(new URL('dist/cjs/index.js', root).pathname) as Record<string, unknown>;
  const names = Object.keys(source).sort();
  assert.deepEqual(Object.keys(esm).sort(), names);
  assert.deepEqual(Object.keys(cjs).sort(), names);
  assert.ok(names.includes('TornadoClient'));
  assert.ok(names.includes('verifyWebhookKey'));
  assert.deepEqual(
    JSON.parse(readFileSync(new URL('dist/cjs/package.json', root), 'utf8')),
    { type: 'commonjs' },
  );
});

test('the CommonJS build works end to end', async () => {
  const cjs = require(new URL('dist/cjs/index.js', root).pathname) as typeof source;
  await withServer(
    (_req, res) => sendJson(res, 404, null),
    async (server) => {
      const client = new cjs.TornadoClient({ apiKey: TEST_API_KEY, baseUrl: server.baseUrl });
      await assert.rejects(client.getJob('missing'), cjs.NotFoundError);
      assert.equal(server.requests[0]!.headers['user-agent'], 'tornado-sdk-typescript/0.1.0');
    },
  );
});

test('package.json carries the expected metadata', () => {
  assert.equal(pkg['license'], 'MIT');
  assert.equal(pkg['homepage'], 'https://tornadoapi.io');
  assert.deepEqual(pkg['repository'], {
    type: 'git',
    url: 'git+https://github.com/Velys-Software/tornado-typescript-sdk.git',
  });
  assert.deepEqual(pkg['dependencies'], undefined, 'no runtime dependency');
});
