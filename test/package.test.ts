// Checks the built package (dist/), as a user would load it: ESM import and CommonJS require.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

import * as source from '../src/index.js';
import { sendJson, TEST_API_KEY, withServer } from './server.js';

const require = createRequire(import.meta.url);
const root = new URL('../../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as Record<string, unknown>;

test('VERSION and User-Agent match package.json', () => {
  assert.equal(source.VERSION, pkg['version']);
  assert.equal(source.USER_AGENT, `tornado-sdk-typescript/${String(pkg['version'])}`);
});

test('every version in the README is the current one', () => {
  const versions = [...readFileSync(new URL('README.md', root), 'utf8').matchAll(/\bv?(\d+\.\d+\.\d+)\b/g)];
  assert.deepEqual([...new Set(versions.map((match) => match[1]))], [source.VERSION]);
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
      assert.equal(server.requests[0]!.headers['user-agent'], source.USER_AGENT);
    },
  );
});

test('the build runs in an edge runtime: web globals, a strict fetch and only node:crypto', async () => {
  const strictFetch = function (this: unknown, ...args: Parameters<typeof fetch>): Promise<Response> {
    if (this !== undefined) throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
    return fetch(...args);
  };
  const sandbox = createContext({
    fetch: strictFetch,
    AbortController, clearTimeout, performance, setTimeout, TextDecoder, URL, URLSearchParams,
  });
  const loaded = new Map<string, Record<string, unknown>>();
  const load = (file: URL): Record<string, unknown> => {
    const known = loaded.get(file.href);
    if (known) return known;
    const module = { exports: {} as Record<string, unknown> };
    loaded.set(file.href, module.exports);
    const wrapper = runInContext(`(function (exports, require) {${readFileSync(file, 'utf8')}\n})`, sandbox) as (
      exports: object,
      require: (name: string) => unknown,
    ) => void;
    wrapper(module.exports, (name) => {
      if (name.startsWith('./')) return load(new URL(name, file));
      // The only Node module that the README asks a Worker to enable.
      if (name === 'node:crypto') return require(name);
      throw new Error(`No such module "${name}"`);
    });
    return module.exports;
  };
  const sdk = load(new URL('dist/cjs/index.js', root)) as unknown as typeof source;

  await withServer(
    (req, res) => sendJson(res, 200, req.method === 'POST' ? { job_id: 'j-1' } : { id: 'j-1', status: 'Completed' }),
    async (server) => {
      const client = new sdk.TornadoClient({ apiKey: TEST_API_KEY, baseUrl: server.baseUrl });
      const created = await client.createJob({ url: 'https://www.youtube.com/watch?v=x' });
      assert.ok('job_id' in created);
      assert.equal((await client.waitForJob(created.job_id)).status, 'Completed');
    },
  );
  assert.equal(sdk.verifyWebhookKey('key', 'key'), true);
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
