import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import type { ServerResponse } from 'node:http';
import { describe, test } from 'node:test';
import { inspect } from 'node:util';

import {
  AuthenticationError,
  BadRequestError,
  ConflictError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  TornadoAbortError,
  TornadoAPIError,
  TornadoClient,
  TornadoConnectionError,
  TornadoError,
  TornadoTimeoutError,
  USER_AGENT,
  WaitTimeoutError,
  type ClientOptions,
  type CreateJobResponse,
  type Job,
} from '../src/index.js';
import { sendJson, sendText, startServer, TEST_API_KEY, withServer, type RecordedRequest } from './server.js';

const JOB_ID = '550e8400-e29b-41d4-a716-446655440000';
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

function client(baseUrl: string, extra: ClientOptions = {}) {
  return new TornadoClient({ apiKey: TEST_API_KEY, baseUrl, ...extra });
}

describe('requests', () => {
  test('createJob sends the key, the SDK User-Agent and a JSON body', async () => {
    await withServer(
      (_req, res) => sendJson(res, 201, { job_id: JOB_ID }),
      async (server) => {
        const result = await client(server.baseUrl).createJob({
          url: VIDEO,
          format: 'mp4',
          max_resolution: '1080',
          filename: 'my-video',
          clips: [{ clip_start: '00:00:10', clip_end: '00:00:20' }],
          storage_provider: 'gcs',
        });
        assert.deepEqual(result, { job_id: JOB_ID });

        const [req] = server.requests;
        assert.ok(req);
        assert.equal(req.method, 'POST');
        assert.equal(req.url, '/jobs');
        assert.equal(req.headers['x-api-key'], TEST_API_KEY);
        assert.equal(req.headers['user-agent'], USER_AGENT);
        assert.equal(req.headers['content-type'], 'application/json');
        assert.equal(req.headers['accept'], 'application/json');
        assert.deepEqual(JSON.parse(req.body), {
          url: VIDEO,
          format: 'mp4',
          max_resolution: '1080',
          filename: 'my-video',
          clips: [{ clip_start: '00:00:10', clip_end: '00:00:20' }],
          storage_provider: 'gcs',
        });
      },
    );
  });

  test('createJob omits undefined options and passes batch responses through', async () => {
    const batch = { batch_id: 'b-1', total_videos: 2, video_jobs: ['j-1', 'j-2'] };
    await withServer(
      (_req, res) => sendJson(res, 201, batch),
      async (server) => {
        const result: CreateJobResponse = await client(server.baseUrl).createJob({
          url: 'https://www.youtube.com/playlist?list=PLxxxx',
          folder: undefined,
          audio_only: true,
        });
        assert.ok('total_videos' in result);
        assert.deepEqual(result.video_jobs, ['j-1', 'j-2']);
        assert.deepEqual(JSON.parse(server.requests[0]!.body), {
          url: 'https://www.youtube.com/playlist?list=PLxxxx',
          audio_only: true,
        });
      },
    );
  });

  test('createJob forwards inline storage and cookies unchanged', async () => {
    await withServer(
      (_req, res) => sendJson(res, 201, { job_id: JOB_ID }),
      async (server) => {
        await client(server.baseUrl).createJob({
          url: VIDEO,
          cookies: '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc',
          storage: {
            provider: 's3',
            endpoint: 'https://s3.us-east-1.amazonaws.com',
            bucket: 'my-videos',
            region: 'us-east-1',
            access_key: 'AKIAEXAMPLE',
            secret_key: 'secretEXAMPLE',
            folder_prefix: 'downloads/',
          },
        });
        const body = JSON.parse(server.requests[0]!.body);
        assert.equal(body.storage.provider, 's3');
        assert.equal(body.storage.folder_prefix, 'downloads/');
        assert.match(body.cookies, /\tSID\t/);
      },
    );
  });

  test('getJob encodes the ID in the path and returns the job', async () => {
    const content_notice = {
      code: 'beginning_unavailable', message: 'The file starts at about 1764 s.',
      estimated_start_seconds: 1764, first_served_segment: 1764,
    };
    const job = { id: JOB_ID, url: VIDEO, status: 'Completed', s3_url: 'https://files.example/v.mp4?verify=1', content_notice };
    await withServer(
      (_req, res) => sendJson(res, 200, job),
      async (server) => {
        const result: Job = await client(server.baseUrl).getJob('a/b?c');
        assert.equal(result.status, 'Completed');
        assert.equal(result.content_notice?.estimated_start_seconds, 1764);
        assert.equal(server.requests[0]!.method, 'GET');
        assert.equal(server.requests[0]!.url, '/jobs/a%2Fb%3Fc');
        assert.equal(server.requests[0]!.headers['content-type'], undefined);
      },
    );
  });

  test('listJobs builds the query string and skips unset parameters', async () => {
    await withServer(
      (_req, res) => sendJson(res, 200, { jobs: [], total: 0, limit: 50, offset: 100 }),
      async (server) => {
        const c = client(server.baseUrl);
        await c.listJobs({ limit: 50, offset: 100, status: 'cancelled_by_admin' });
        await c.listJobs();
        await c.listJobs({ status: 'failed' });
        assert.deepEqual(
          server.requests.map((r) => r.url),
          ['/jobs?limit=50&offset=100&status=cancelled_by_admin', '/jobs', '/jobs?status=failed'],
        );
      },
    );
  });

  test('cancelJob, retryJob and deleteJobFile use the documented routes', async () => {
    await withServer(
      (req, res) => {
        if (req.method === 'DELETE' && req.url === `/jobs/${JOB_ID}`) {
          return sendJson(res, 200, { message: 'Job cancelled successfully', job_id: JOB_ID, status: 'cancelled' });
        }
        if (req.method === 'POST' && req.url === `/jobs/${JOB_ID}/retry`) {
          return sendJson(res, 201, { job_id: 'new', original_job_id: JOB_ID, message: 'Job re-queued successfully' });
        }
        if (req.method === 'DELETE' && req.url === `/jobs/${JOB_ID}/file`) {
          return sendJson(res, 200, { message: 'File deleted successfully', job_id: JOB_ID, deleted_key: 'videos/v.mp4' });
        }
        return sendJson(res, 404, { error: 'unexpected' });
      },
      async (server) => {
        const c = client(server.baseUrl);
        assert.equal((await c.cancelJob(JOB_ID)).status, 'cancelled');
        assert.equal((await c.retryJob(JOB_ID)).job_id, 'new');
        assert.equal((await c.deleteJobFile(JOB_ID)).deleted_key, 'videos/v.mp4');
        const storage = {
          provider: 's3' as const,
          endpoint: 'https://acc.r2.cloudflarestorage.com',
          bucket: 'b',
          region: 'auto',
          access_key: 'ak',
          secret_key: 'sk',
        };
        await c.deleteJobFile(JOB_ID, { storage });

        const [cancel, retry, del, delWithBody] = server.requests;
        assert.equal(cancel!.body, '');
        assert.equal(retry!.body, '');
        assert.equal(del!.body, '');
        assert.equal(del!.headers['content-type'], undefined);
        assert.equal(delWithBody!.headers['content-type'], 'application/json');
        assert.deepEqual(JSON.parse(delWithBody!.body), { storage });
      },
    );
  });

  test('calls fetch without a receiver, as edge runtimes require', async () => {
    let receiver: unknown = 'not called';
    const strictFetch = function (this: unknown): Promise<Response> {
      receiver = this;
      return Promise.resolve(Response.json({ job_id: JOB_ID }));
    };
    await client('https://api.example.test', { fetch: strictFetch }).createJob({ url: VIDEO });
    assert.equal(receiver, undefined);
  });

  test('createBulkJobs turns URL strings into items and keeps shared options', async () => {
    await withServer(
      (_req, res) => sendJson(res, 201, { batch_id: 'b', total_jobs: 2, job_ids: ['1', '2'] }),
      async (server) => {
        const result = await client(server.baseUrl).createBulkJobs({
          jobs: ['https://youtube.com/watch?v=video1', { url: 'https://youtube.com/watch?v=video2', filename: 'second' }],
          folder: 'music',
          audio_only: true,
          format: 'm4a',
          webhook_url: 'https://example.com/hook',
        });
        assert.equal(result.total_jobs, 2);
        assert.equal(server.requests[0]!.url, '/jobs/bulk');
        assert.deepEqual(JSON.parse(server.requests[0]!.body), {
          jobs: [{ url: 'https://youtube.com/watch?v=video1' }, { url: 'https://youtube.com/watch?v=video2', filename: 'second' }],
          folder: 'music',
          audio_only: true,
          format: 'm4a',
          webhook_url: 'https://example.com/hook',
        });
      },
    );
  });

  test('batch routes: get, rename, start', async () => {
    await withServer(
      (req, res) => {
        if (req.method === 'GET') {
          return sendJson(res, 200, {
            id: 'b1', show_url: 'https://open.spotify.com/show/x', status: 'paused', folder: null,
            total_episodes: 2, completed_episodes: 0, failed_episodes: 0, skipped_episodes: 0, episode_jobs: ['1', '2'],
          });
        }
        if (req.method === 'PATCH') return sendJson(res, 200, { updated: 1, errors: ['Job xyz does not belong to this batch'] });
        return sendJson(res, 200, { batch_id: 'b1', started_jobs: 2, status: 'processing' });
      },
      async (server) => {
        const c = client(server.baseUrl);
        assert.equal((await c.getBatch('b1')).status, 'paused');
        const renamed = await c.renameBatchJobs('b1', [{ job_id: '1', filename: '01 - Intro' }]);
        assert.equal(renamed.errors.length, 1);
        assert.equal((await c.startBatch('b1')).started_jobs, 2);
        assert.deepEqual(
          server.requests.map((r) => `${r.method} ${r.url}`),
          ['GET /batch/b1', 'PATCH /batch/b1/jobs', 'POST /batch/b1/start'],
        );
        assert.deepEqual(JSON.parse(server.requests[1]!.body), { renames: [{ job_id: '1', filename: '01 - Intro' }] });
      },
    );
  });

  test('metadata, is-short, Spotify hasVideo and usage', async () => {
    await withServer(
      (req, res) => {
        switch (`${req.method} ${req.url}`) {
          case 'POST /metadata':
            return sendJson(res, 200, { title: 'T', duration: 213.0, width: 1920, height: 1080, upload_date: '20091025' });
          case 'POST /is-short':
            return sendJson(res, 200, { is_short: true, video_type: 'short', width: 1080, height: 1920, aspect_ratio: 1.778, duration_seconds: 33 });
          case 'GET /spotify/show/11VjrLJfoiNvgjjqov4RWh/hasVideo':
            return sendJson(res, 200, { show_id: '11VjrLJfoiNvgjjqov4RWh', has_video: true, episodes_scanned: 100, total_episodes: 100, determinate: true, cached: false });
          case 'GET /usage':
            return sendJson(res, 200, { client_name: 'App', usage_count: 3, storage_usage_gb: 1.5 });
          default:
            return sendJson(res, 404, { error: 'unexpected' });
        }
      },
      async (server) => {
        const c = client(server.baseUrl);
        assert.equal((await c.getMetadata(VIDEO)).duration, 213);
        assert.equal((await c.isShort('https://www.youtube.com/shorts/SXHMnicI6Pg')).video_type, 'short');
        assert.equal((await c.getSpotifyShowHasVideo('11VjrLJfoiNvgjjqov4RWh')).has_video, true);
        assert.equal((await c.getUsage()).usage_count, 3);
        assert.deepEqual(JSON.parse(server.requests[0]!.body), { url: VIDEO });
        assert.deepEqual(JSON.parse(server.requests[1]!.body), { url: 'https://www.youtube.com/shorts/SXHMnicI6Pg' });
      },
    );
  });

  test('a trailing slash on baseUrl is ignored', async () => {
    await withServer(
      (_req, res) => sendJson(res, 200, { client_name: 'App', usage_count: 0, storage_usage_gb: 0 }),
      async (server) => {
        await client(`${server.baseUrl}///`).getUsage();
        assert.equal(server.requests[0]!.url, '/usage');
      },
    );
  });
});

describe('errors', () => {
  const cases: Array<{
    name: string;
    status: number;
    body?: unknown;
    text?: string;
    type: new (...args: never[]) => TornadoAPIError;
    code: string | undefined;
    message: string;
  }> = [
    { name: '400 JSON sentence', status: 400, body: { error: 'Invalid video URL' }, type: BadRequestError, code: 'Invalid video URL', message: '400 Invalid video URL' },
    { name: '401 empty body', status: 401, text: '', type: AuthenticationError, code: undefined, message: '401 (no response body)' },
    { name: '401 stable code', status: 401, body: { error: 'invalid_api_key', message: 'This API key has been revoked' }, type: AuthenticationError, code: 'invalid_api_key', message: '401 invalid_api_key: This API key has been revoked' },
    { name: '403 budget_paused', status: 403, body: { error: 'budget_paused', message: 'Monthly budget reached.', billing_url: 'https://dash.tornadoapi.io/dashboard/billing' }, type: PermissionDeniedError, code: 'budget_paused', message: '403 budget_paused: Monthly budget reached.' },
    { name: '403 Cloudflare plain text', status: 403, text: 'error code: 1010', type: PermissionDeniedError, code: undefined, message: '403 error code: 1010' },
    { name: '404 null body', status: 404, text: 'null', type: NotFoundError, code: undefined, message: '404 (no response body)' },
    { name: '409 conflict', status: 409, body: { error: 'The stored object is not proven to belong to this job; it was not deleted' }, type: ConflictError, code: 'The stored object is not proven to belong to this job; it was not deleted', message: '409 The stored object is not proven to belong to this job; it was not deleted' },
    { name: '422 plain text', status: 422, text: 'missing field `url`', type: TornadoAPIError, code: undefined, message: '422 missing field `url`' },
  ];

  for (const c of cases) {
    test(`${c.name} -> ${c.type.name}`, async () => {
      await withServer(
        (_req, res) => (c.text !== undefined ? sendText(res, c.status, c.text) : sendJson(res, c.status, c.body)),
        async (server) => {
          const error = await client(server.baseUrl).getJob(JOB_ID).then(
            () => assert.fail('expected an error'),
            (e: unknown) => e,
          );
          assert.ok(error instanceof c.type, `got ${String(error)}`);
          assert.ok(error instanceof TornadoAPIError);
          assert.ok(error instanceof TornadoError);
          assert.equal(error.status, c.status);
          assert.equal(error.code, c.code);
          assert.equal(error.message, c.message);
          assert.equal(error.method, 'GET');
          assert.equal(error.path, `/jobs/${JOB_ID}`);
          assert.equal(server.requests.length, 1, 'a 4xx is not retried');
          if (c.body !== undefined) assert.deepEqual(error.body, c.body);
        },
      );
    });
  }

  test('a 2xx with a non-JSON body is an error', async () => {
    await withServer(
      (_req, res) => sendText(res, 200, '<html>ok</html>'),
      async (server) => {
        await assert.rejects(client(server.baseUrl).getUsage(), (e: unknown) => e instanceof TornadoError && /non-JSON/.test(e.message));
      },
    );
  });

  test('a 2xx with an empty body is an error, not a null result', async () => {
    await withServer(
      (_req, res) => sendText(res, 200, ''),
      async (server) => {
        await assert.rejects(client(server.baseUrl).getJob(JOB_ID), (e: unknown) => e instanceof TornadoError && /non-JSON/.test(e.message));
      },
    );
  });

  test('a redirect is not followed, so the key never reaches another host', async () => {
    await withServer(
      (_req, res) => sendJson(res, 200, { leaked: true }),
      async (other) => {
        await withServer(
          (_req, res) => {
            res.writeHead(302, { location: `${other.baseUrl}/usage` });
            res.end();
          },
          async (server) => {
            await assert.rejects(client(server.baseUrl).getUsage(), (e: unknown) => {
              assert.ok(e instanceof TornadoAPIError);
              assert.equal(e.status, 302);
              assert.match(e.message, /does not follow redirects/);
              return true;
            });
            assert.equal(server.requests.length, 1);
            assert.equal(other.requests.length, 0);
          },
        );
      },
    );
  });
});

describe('retries', () => {
  test('429 is retried after Retry-After, then succeeds', async () => {
    await withServer(
      (_req, res, i) =>
        i === 0
          ? sendJson(res, 429, { error: 'rate_limit_exceeded', retry_after: 1 }, { 'retry-after': '1' })
          : sendJson(res, 201, { job_id: JOB_ID }),
      async (server) => {
        const start = performance.now();
        const result = await client(server.baseUrl).createJob({ url: VIDEO });
        const elapsed = performance.now() - start;
        assert.deepEqual(result, { job_id: JOB_ID });
        assert.equal(server.requests.length, 2);
        assert.ok(elapsed >= 950, `waited only ${elapsed} ms`);
      },
    );
  });

  test('retry_after in the JSON body is used when there is no header', async () => {
    await withServer(
      (_req, res, i) =>
        i === 0
          ? sendJson(res, 503, { error: 'capacity', retry_after: 0 })
          : sendJson(res, 200, { title: 'ok' }),
      async (server) => {
        const result = await client(server.baseUrl).getMetadata(VIDEO);
        assert.equal(result.title, 'ok');
        assert.equal(server.requests.length, 2);
      },
    );
  });

  test('5xx on a read is retried with a growing delay, then the last error is thrown', async () => {
    await withServer(
      (_req, res) => sendJson(res, 502, { error: 'Bad gateway' }),
      async (server) => {
        const start = performance.now();
        await assert.rejects(client(server.baseUrl, { maxRetries: 2 }).getJob(JOB_ID), InternalServerError);
        const elapsed = performance.now() - start;
        assert.equal(server.requests.length, 3);
        // Backoff: 250-500 ms then 500-1000 ms.
        assert.ok(elapsed >= 700, `waited only ${elapsed} ms`);
      },
    );
  });

  test('createJob is not retried on an ambiguous 5xx (no duplicate job)', async () => {
    await withServer(
      (_req, res) => sendJson(res, 503, { error: 'Service is draining, try another node', retry_after: 0 }),
      async (server) => {
        await assert.rejects(client(server.baseUrl).createJob({ url: VIDEO }), (e: unknown) => {
          assert.ok(e instanceof InternalServerError);
          assert.equal(e.retryAfterMs, 0);
          return true;
        });
        assert.equal(server.requests.length, 1);
      },
    );
  });

  test('createJob, createBulkJobs and retryJob are retried on documented pre-admission 5xx codes', async () => {
    for (const code of ['rate_limiter_unavailable', 'billing_status_unavailable', 'internal_error', 'credential_encryption_unavailable', 'service_unavailable', 'quota_unavailable', 'service_busy']) {
      await withServer(
        (req, res, i) => {
          if (i % 2 === 0) return sendJson(res, code === 'internal_error' ? 500 : 503, { error: code }, { 'retry-after': '0' });
          if (req.url === '/jobs/bulk') return sendJson(res, 201, { batch_id: 'b', total_jobs: 1, job_ids: ['1'] });
          if (req.url.endsWith('/retry')) return sendJson(res, 201, { job_id: 'n', original_job_id: JOB_ID, message: 'ok' });
          return sendJson(res, 201, { job_id: JOB_ID });
        },
        async (server) => {
          const c = client(server.baseUrl);
          await c.createJob({ url: VIDEO });
          await c.createBulkJobs({ jobs: [VIDEO] });
          await c.retryJob(JOB_ID);
          assert.equal(server.requests.length, 6, code);
        },
      );
    }
  });

  test('a code the API says never to retry is not retried, even as 429 or 503', async () => {
    for (const [status, code] of [[429, 'monthly_job_limit_reached'], [503, 'job_creation_unavailable']] as const) {
      await withServer(
        (_req, res) => sendJson(res, status, { error: code, message: 'no retry' }, { 'retry-after': '0' }),
        async (server) => {
          await assert.rejects(client(server.baseUrl).getUsage(), (e: unknown) => {
            assert.ok(e instanceof TornadoAPIError);
            assert.equal(e.code, code);
            return true;
          });
          assert.equal(server.requests.length, 1, code);
        },
      );
    }
  });

  test('an idempotency key still in progress is sent again after its wait', async () => {
    await withServer(
      (_req, res, i) =>
        i === 0
          ? sendJson(res, 409, { error: 'idempotency_key_in_progress', message: 'Retry in 2 seconds.', retry_after: 0 }, { 'retry-after': '0' })
          : sendJson(res, 200, { client_name: 'A', usage_count: 0, storage_usage_gb: 0 }),
      async (server) => {
        await client(server.baseUrl).getUsage();
        assert.equal(server.requests.length, 2);
      },
    );
  });

  test('a Retry-After longer than 60 s is not waited for', async () => {
    await withServer(
      (_req, res) => sendJson(res, 429, { error: 'Server is at capacity, please retry later' }, { 'retry-after': '120' }),
      async (server) => {
        const start = performance.now();
        await assert.rejects(client(server.baseUrl).getUsage(), (e: unknown) => {
          assert.ok(e instanceof RateLimitError);
          assert.equal(e.retryAfterMs, 120_000);
          return true;
        });
        assert.equal(server.requests.length, 1);
        assert.ok(performance.now() - start < 1000);
      },
    );
  });

  test('Retry-After as an HTTP date is understood', async () => {
    await withServer(
      (_req, res, i) =>
        i === 0
          ? sendJson(res, 429, { error: 'rate_limit_exceeded' }, { 'retry-after': new Date(Date.now() - 1000).toUTCString() })
          : sendJson(res, 200, { client_name: 'A', usage_count: 0, storage_usage_gb: 0 }),
      async (server) => {
        await client(server.baseUrl).getUsage();
        assert.equal(server.requests.length, 2);
      },
    );
  });

  test('maxRetries: 0 on a call disables retries', async () => {
    await withServer(
      (_req, res) => sendJson(res, 429, { error: 'rate_limit_exceeded' }, { 'retry-after': '0' }),
      async (server) => {
        await assert.rejects(client(server.baseUrl).getUsage({ maxRetries: 0 }), RateLimitError);
        assert.equal(server.requests.length, 1);
      },
    );
  });

  test('a timed-out read is retried', async () => {
    await withServer(
      (_req, res, i) => {
        if (i === 0) return; // never answers
        sendJson(res, 200, { id: JOB_ID, url: VIDEO, status: 'Pending' });
      },
      async (server) => {
        const job = await client(server.baseUrl, { timeoutMs: 150 }).getJob(JOB_ID);
        assert.equal(job.status, 'Pending');
        assert.equal(server.requests.length, 2);
      },
    );
  });

  test('a timed-out createJob is not resent', async () => {
    await withServer(
      () => undefined,
      async (server) => {
        await assert.rejects(
          client(server.baseUrl, { timeoutMs: 150 }).createJob({ url: VIDEO }),
          (e: unknown) => e instanceof TornadoTimeoutError && e instanceof TornadoConnectionError && /timed out after 150 ms/.test(e.message),
        );
        assert.equal(server.requests.length, 1);
      },
    );
  });

  test('a refused connection becomes TornadoConnectionError', async () => {
    const server = await startServer((_req, res) => sendJson(res, 200, {}));
    const { baseUrl } = server;
    await server.close();
    await assert.rejects(
      client(baseUrl, { maxRetries: 0 }).getUsage(),
      (e: unknown) => e instanceof TornadoConnectionError && !(e instanceof TornadoTimeoutError) && /GET \/usage failed/.test(e.message),
    );
  });

  test('an AbortSignal stops a call, including during a retry wait', async () => {
    await withServer(
      (_req, res) => sendJson(res, 429, { error: 'rate_limit_exceeded' }, { 'retry-after': '30' }),
      async (server) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 100);
        const start = performance.now();
        await assert.rejects(client(server.baseUrl).getUsage({ signal: controller.signal }), TornadoAbortError);
        assert.ok(performance.now() - start < 2000);
        assert.equal(server.requests.length, 1);
      },
    );
    await assert.rejects(
      client('http://127.0.0.1:9').getUsage({ signal: AbortSignal.abort() }),
      TornadoAbortError,
    );
  });
});

describe('a call whose first outcome is unknown', () => {
  test('a creation answered with a 2xx is never resent, and the error says that its ID was lost', async () => {
    const creations: Array<(c: TornadoClient) => Promise<unknown>> = [
      (c) => c.createJob({ url: VIDEO }),
      (c) => c.createBulkJobs({ jobs: [VIDEO] }),
      (c) => c.retryJob(JOB_ID),
    ];
    const bodies: Array<{ name: string; type: typeof TornadoError; answer: (res: ServerResponse) => void }> = [
      { name: 'cut', type: TornadoConnectionError, answer: (res) => void res.write('{"job', () => res.destroy()) },
      { name: 'stalled', type: TornadoTimeoutError, answer: (res) => void res.write('{"job') },
      { name: 'empty', type: TornadoError, answer: (res) => void res.end() },
      { name: 'truncated', type: TornadoError, answer: (res) => void res.end('{"job') },
    ];
    for (const { name, type, answer } of bodies) {
      for (const create of creations) {
        await withServer(
          (_req, res) => {
            res.writeHead(201, { 'content-type': 'application/json' });
            answer(res);
          },
          async (server) => {
            await assert.rejects(create(client(server.baseUrl, { timeoutMs: 300, maxRetries: 3 })), (e: unknown) => {
              assert.ok(e instanceof type, `${name}: ${String(e)}`);
              assert.match(e.message, /was created, but its ID was lost.*listJobs/, name);
              return true;
            });
            assert.equal(server.requests.length, 1, name);
          },
        );
      }
    }
  });

  test('a batch created behind a gateway 524 is not sent again and is found with listJobs', async () => {
    const url = 'https://open.spotify.com/show/7iQXmUT7XGuZSzAMjoNWlX';
    await withServer(
      (req, res) => {
        if (req.method === 'POST') return sendText(res, 524, 'error code: 524');
        if (req.url === '/batch/b-1') return sendJson(res, 200, { id: 'b-1', show_url: url, status: 'processing' });
        return sendJson(res, 200, { jobs: [{ id: 'j-1', url: 'https://open.spotify.com/episode/x', status: 'Pending', batch_id: 'b-1' }], total: 1, limit: 100, offset: 0 });
      },
      async (server) => {
        const c = client(server.baseUrl);
        await assert.rejects(c.createJob({ url }), (e: unknown) => e instanceof InternalServerError && e.status === 524);
        const { jobs } = await c.listJobs({ limit: 100 });
        const batchId = jobs[0]!.batch_id;
        assert.equal(batchId, 'b-1');
        assert.equal((await c.getBatch(batchId)).show_url, url);
        assert.equal(server.requests.filter((r) => r.method === 'POST').length, 1);
      },
    );
  });

  /** The first DELETE gets a 5xx, the next one the 400 of a job that has nothing left to cancel or delete. */
  const repeated = (refusal: string, jobStatus: number, job: unknown) => (req: RecordedRequest, res: ServerResponse, i: number) => {
    if (req.method === 'GET') return sendJson(res, jobStatus, job);
    return i === 0
      ? sendJson(res, 502, { error: 'Bad gateway' }, { 'retry-after': '0' })
      : sendJson(res, 400, { error: refusal });
  };
  const finished = 'Job cannot be cancelled (already finished)';

  test('a cancel refused after a 5xx succeeds when the job is Cancelled', async () => {
    await withServer(repeated(finished, 200, { id: JOB_ID, url: VIDEO, status: 'Cancelled' }), async (server) => {
      const result = await client(server.baseUrl).cancelJob(JOB_ID);
      assert.equal(result.job_id, JOB_ID);
      assert.equal(result.status, 'cancelled');
      assert.deepEqual(server.requests.map((r) => r.method), ['DELETE', 'DELETE', 'GET']);
    });
  });

  test('a cancel refused after a 5xx throws the 400 when the job is not known to be Cancelled', async () => {
    for (const [status, job] of [[200, { id: JOB_ID, url: VIDEO, status: 'Completed' }], [503, { error: 'capacity' }]] as const) {
      await withServer(repeated(finished, status, job), async (server) => {
        await assert.rejects(client(server.baseUrl).cancelJob(JOB_ID), BadRequestError);
        assert.deepEqual(server.requests.map((r) => r.method), ['DELETE', 'DELETE', 'GET'], 'the job is read once');
      });
    }
  });

  test('a cancel refused at once, or after a 429, throws the 400 without reading the job', async () => {
    for (const limited of [false, true]) {
      await withServer(
        (_req, res, i) =>
          limited && i === 0
            ? sendJson(res, 429, { error: 'rate_limit_exceeded' }, { 'retry-after': '0' })
            : sendJson(res, 400, { error: finished }),
        async (server) => {
          await assert.rejects(client(server.baseUrl).cancelJob(JOB_ID), BadRequestError);
          assert.ok(server.requests.every((r) => r.method === 'DELETE'));
        },
      );
    }
  });

  test('a file deletion refused after a 5xx throws that 5xx, not the 400', async () => {
    await withServer(repeated('Job has no file to delete', 200, {}), async (server) => {
      await assert.rejects(client(server.baseUrl).deleteJobFile(JOB_ID), (e: unknown) => e instanceof InternalServerError && e.status === 502);
      assert.deepEqual(server.requests.map((r) => r.method), ['DELETE', 'DELETE']);
    });
    await withServer((_req, res) => sendJson(res, 400, { error: 'Job has no file to delete' }), async (server) => {
      await assert.rejects(client(server.baseUrl).deleteJobFile(JOB_ID), BadRequestError);
    });
  });
});

describe('API key protection', () => {
  test('the key never appears in errors, even when the server echoes it', async () => {
    await withServer(
      (req, res) =>
        sendText(res, 500, `{"error":"internal_error","message":"bad key ${String(req.headers['x-api-key'])}"}`, {
          'x-echo': String(req.headers['x-api-key']),
        }),
      async (server) => {
        const error = await client(server.baseUrl, { maxRetries: 0 }).getUsage().then(
          () => assert.fail('expected an error'),
          (e: unknown) => e as InternalServerError,
        );
        assert.ok(error instanceof InternalServerError);
        assert.equal(error.code, 'internal_error');
        const views = [
          error.message,
          String(error),
          error.stack ?? '',
          inspect(error, { depth: 10, showHidden: true }),
          JSON.stringify(error.body),
          JSON.stringify(error.headers),
        ];
        for (const view of views) assert.ok(!view.includes(TEST_API_KEY), view);
        assert.match(error.message, /\[REDACTED\]/);
      },
    );
  });

  test('the key never appears in the client representation', () => {
    const c = new TornadoClient({ apiKey: TEST_API_KEY });
    for (const view of [inspect(c, { showHidden: true, depth: 10 }), JSON.stringify(c), String(c), Object.keys(c).join()]) {
      assert.ok(!view.includes(TEST_API_KEY), view);
    }
    assert.match(inspect(c), /api\.tornadoapi\.io/);
  });

  test('a key with a line break is refused without being echoed', () => {
    assert.throws(
      () => new TornadoClient({ apiKey: `${TEST_API_KEY}\n` }),
      (e: unknown) => e instanceof TornadoError && !e.message.includes(TEST_API_KEY),
    );
  });

  test('the key defaults to TORNADO_API_KEY and is required', () => {
    const previous = process.env['TORNADO_API_KEY'];
    try {
      delete process.env['TORNADO_API_KEY'];
      assert.throws(() => new TornadoClient(), (e: unknown) => e instanceof TornadoError && /Missing API key/.test(e.message));
      process.env['TORNADO_API_KEY'] = TEST_API_KEY;
      assert.equal(new TornadoClient().baseUrl, 'https://api.tornadoapi.io');
    } finally {
      if (previous === undefined) delete process.env['TORNADO_API_KEY'];
      else process.env['TORNADO_API_KEY'] = previous;
    }
  });
});

describe('waiting', () => {
  test('waitForJob polls until a final status and reports each state', async () => {
    const states = ['Pending', 'Processing', 'Completed'];
    await withServer(
      (_req, res, i) => sendJson(res, 200, { id: JOB_ID, url: VIDEO, status: states[Math.min(i, 2)], step: 'Downloading' }),
      async (server) => {
        const seen: string[] = [];
        const job = await client(server.baseUrl).waitForJob(JOB_ID, {
          pollIntervalMs: 10,
          onPoll: (j) => seen.push(j.status),
        });
        assert.equal(job.status, 'Completed');
        assert.deepEqual(seen, states);
        assert.equal(server.requests.length, 3);
      },
    );
  });

  for (const status of ['Failed', 'Warning', 'Skipped', 'Cancelled', 'CancelledByAdmin']) {
    test(`waitForJob returns a ${status} job without throwing`, async () => {
      await withServer(
        (_req, res) => sendJson(res, 200, { id: JOB_ID, url: VIDEO, status, error: 'x', error_type: 'warning' }),
        async (server) => {
          const job = await client(server.baseUrl).waitForJob(JOB_ID, { pollIntervalMs: 10 });
          assert.equal(job.status, status);
        },
      );
    });
  }

  test('waitForJob throws WaitTimeoutError with the last state; an unknown status is not final', async () => {
    await withServer(
      (_req, res) => sendJson(res, 200, { id: JOB_ID, url: VIDEO, status: 'SomethingNew' }),
      async (server) => {
        const start = performance.now();
        const error = await client(server.baseUrl)
          .waitForJob(JOB_ID, { pollIntervalMs: 20, timeoutMs: 150 })
          .then(() => assert.fail('expected a timeout'), (e: unknown) => e);
        const elapsed = performance.now() - start;
        assert.ok(error instanceof WaitTimeoutError);
        assert.equal(error.id, JOB_ID);
        assert.equal((error.last as Job).status, 'SomethingNew');
        assert.ok(elapsed >= 140 && elapsed < 2000, `elapsed ${elapsed}`);
        assert.ok(server.requests.length >= 3);
      },
    );
  });

  test('waitForJob survives a transient 503 thanks to retries', async () => {
    await withServer(
      (_req, res, i) =>
        i === 0
          ? sendJson(res, 503, { error: 'rate_limiter_unavailable' }, { 'retry-after': '0' })
          : sendJson(res, 200, { id: JOB_ID, url: VIDEO, status: 'Completed' }),
      async (server) => {
        const job = await client(server.baseUrl).waitForJob(JOB_ID, { pollIntervalMs: 10 });
        assert.equal(job.status, 'Completed');
      },
    );
  });

  test('the wait limit also bounds a status read that gets no answer', async () => {
    const hangAfter = (answered: number) =>
      withServer(
        (_req, res, i) => {
          if (i < answered) sendJson(res, 200, { id: JOB_ID, url: VIDEO, status: 'Processing' });
        },
        async (server) => {
          const start = performance.now();
          const error = await client(server.baseUrl, { timeoutMs: 4_000 })
            .waitForJob(JOB_ID, { pollIntervalMs: 20, timeoutMs: 100 })
            .then(() => assert.fail('expected a timeout'), (e: unknown) => e);
          const elapsed = performance.now() - start;
          if (answered > 0) {
            assert.ok(error instanceof WaitTimeoutError, String(error));
            assert.equal((error.last as Job).status, 'Processing');
          } else {
            assert.ok(error instanceof TornadoTimeoutError, String(error));
          }
          assert.ok(elapsed < 8_000, `elapsed ${elapsed}`);
        },
      );
    await Promise.all([hangAfter(0), hangAfter(1)]);
  });

  test('waitForJob can be aborted', async () => {
    await withServer(
      (_req, res) => sendJson(res, 200, { id: JOB_ID, url: VIDEO, status: 'Processing' }),
      async (server) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 80);
        await assert.rejects(
          client(server.baseUrl).waitForJob(JOB_ID, { pollIntervalMs: 1000, signal: controller.signal }),
          TornadoAbortError,
        );
      },
    );
  });

  test('waitForBatch polls until completed or finished', async () => {
    await withServer(
      (_req, res, i) =>
        sendJson(res, 200, {
          id: 'b1', show_url: 'https://open.spotify.com/show/x', status: i < 2 ? 'processing' : 'finished',
          total_episodes: 3, completed_episodes: i, failed_episodes: 1, skipped_episodes: 0, episode_jobs: ['1', '2', '3'],
        }),
      async (server) => {
        const batch = await client(server.baseUrl).waitForBatch('b1', { pollIntervalMs: 10 });
        assert.equal(batch.status, 'finished');
        assert.equal(server.requests.length, 3);
      },
    );
  });
});

describe('argument checks', () => {
  test('empty IDs and bad options are rejected before any request', async () => {
    const c = new TornadoClient({ apiKey: TEST_API_KEY, baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(c.getJob(''), TypeError);
    await assert.rejects(c.waitForJob(''), TypeError);
    await assert.rejects(c.getBatch(undefined as unknown as string), TypeError);
    // URL parsing resolves dot segments, even percent-encoded: they would reach another route.
    for (const dots of ['.', '..']) await assert.rejects(c.cancelJob(dots), TypeError);
    await assert.rejects(c.waitForJob(JOB_ID, { pollIntervalMs: 0 }), RangeError);
    await assert.rejects(c.createBulkJobs({} as never), TypeError);
    await assert.rejects(c.getUsage({ maxRetries: -1 }), RangeError);
    assert.throws(() => new TornadoClient({ apiKey: TEST_API_KEY, timeoutMs: 0 }), RangeError);
    assert.throws(() => new TornadoClient({ apiKey: TEST_API_KEY, baseUrl: 'ftp://x' }), TypeError);
  });

  test('a body that cannot be serialised leaves no timer and no listener behind', async () => {
    // Missing from @types/node 18.
    const { getActiveResourcesInfo } = process as unknown as { getActiveResourcesInfo(): string[] };
    const timers = () => getActiveResourcesInfo().filter((name) => name === 'Timeout').length;
    const { signal } = new AbortController();
    const c = new TornadoClient({ apiKey: TEST_API_KEY, baseUrl: 'http://127.0.0.1:9' });
    const before = timers();
    await assert.rejects(c.createJob({ url: VIDEO, max_duration: 60n as never }, { signal }), TypeError);
    assert.equal(timers(), before);
    assert.equal(getEventListeners(signal, 'abort').length, 0);
  });
});
