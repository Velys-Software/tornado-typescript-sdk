# Tornado API SDK for TypeScript and JavaScript

Every method, option and default: [REFERENCE.md](https://github.com/Velys-Software/tornado-typescript-sdk/blob/main/REFERENCE.md).

Official client for [Tornado API](https://tornadoapi.io). Send a YouTube or Spotify URL; Tornado delivers the video or audio file to your storage (S3-compatible, Azure Blob, Google Cloud Storage, Alibaba OSS) or to Tornado-managed storage.

- Runs on a server: Node.js 18 or later, or a Cloudflare Worker with the `nodejs_compat` flag. Never use it in a web page: that would publish your API key.
- Uses the built-in `fetch`; no runtime dependency.
- ES modules and CommonJS, with TypeScript types included. Works from plain JavaScript.
- Product page: <https://tornadoapi.io/youtube-downloader-api>
- API documentation: <https://docs.tornadoapi.io>

## Installation

Install from GitHub (npm builds the package from source during installation):

```bash
npm install github:Velys-Software/tornado-typescript-sdk#v0.1.1
```

The package is then imported as `tornado-api`. Registry package coming soon.

## Quick start

```ts
import { TornadoClient } from 'tornado-api';

const tornado = new TornadoClient({ apiKey: process.env.TORNADO_API_KEY });

const created = await tornado.createJob({ url: 'https://www.youtube.com/watch?v=VIDEO_ID' });
if ('job_id' in created) {
  const job = await tornado.waitForJob(created.job_id);
  console.log(job.status, job.s3_url);
}
```

From CommonJS: `const { TornadoClient } = require('tornado-api');`

`apiKey` defaults to the `TORNADO_API_KEY` environment variable. Get a key from the [dashboard](https://dash.tornadoapi.io).

`createJob` takes the options documented for [`POST /jobs`](https://docs.tornadoapi.io/api-reference/jobs/create), with their documented names: `format`, `video_codec`, `audio_codec`, `audio_bitrate`, `video_quality`, `quality_preset`, `max_resolution`, `audio_only`, `filename`, `folder`, `clip_start`/`clip_end` or `clips`, `live_recording`, `live_from_start`, `max_duration`, `wait_for_video`, `download_subtitles`, `download_thumbnail`, `webhook_url`, `enable_progress_webhook`, `storage` or `storage_provider`, `paused`, `cookies`.

A genuine YouTube playlist (`list=PL…`, `UU…`, `OL…`), a YouTube channel URL or a Spotify show creates a **batch** of jobs instead of one job: the response then has a `batch_id`. Check the URL before sending it.

## Waiting for a job

`waitForJob` polls `GET /jobs/{id}` until the job reaches a final status and returns it. It does not throw when the job ends as `Failed` or `Warning`: read `status`, then `failure_kind` when present.

```ts
import { TornadoClient, WaitTimeoutError } from 'tornado-api';

const tornado = new TornadoClient();

try {
  const job = await tornado.waitForJob(jobId, {
    pollIntervalMs: 3_000,      // default 3 s
    timeoutMs: 20 * 60_000,     // default 30 min; Infinity to wait without limit
    onPoll: (j) => console.log(j.status, j.step),
  });

  switch (job.status) {
    case 'Completed':
      console.log('File:', job.s3_url); // signed URL: use it unchanged, query string included
      break;
    case 'Warning': // the source refused the content (private, geo-blocked, ...)
    case 'Failed':
      console.log(job.failure_kind ?? 'no typed verdict', job.error);
      break;
    default: // Skipped, Cancelled, CancelledByAdmin
      console.log(job.status, job.error);
  }
} catch (error) {
  if (error instanceof WaitTimeoutError) {
    // The job is still running on the server; it was not cancelled.
    console.log('Still', (error.last as { status: string }).status);
  } else {
    throw error;
  }
}
```

For a playlist, channel or show, wait on the batch:

```ts
// Listing a large collection can take longer than the default 60 s.
const created = await tornado.createJob(
  { url: 'https://open.spotify.com/show/7iQXmUT7XGuZSzAMjoNWlX' },
  { timeoutMs: 2 * 60_000 },
);
if ('batch_id' in created) {
  const batch = await tornado.waitForBatch(created.batch_id, { timeoutMs: Infinity });
  console.log(batch.status, batch.completed_episodes, '/', batch.total_episodes);
}
```

Both helpers accept an `AbortSignal` (`signal`).

Listing a large playlist, channel or show can take minutes. Waiting longer than about 2 minutes does not help: a gateway can then answer 5xx while the API still creates the batch. After a 5xx or a timeout, do not send the request again before you have looked for the batch:

```ts
const { jobs } = await tornado.listJobs({ limit: 100 }); // newest first
const recentBatches = new Set(jobs.flatMap((job) => job.batch_id ?? []));
```

`getBatch(batchId)` returns the URL you submitted as `show_url`. It answers 404 while the batch is still being created, and for the `batch_id` of a bulk request.

## Creating many jobs

`createBulkJobs` creates up to 100 jobs that share the same options. The API can accept only some of them: `rejected_jobs` then holds the positions, in the list you sent, of the items to submit again.

```ts
const items = [
  { url: 'https://www.youtube.com/watch?v=VIDEO_1' },
  { url: 'https://www.youtube.com/watch?v=VIDEO_2', filename: 'second-video' },
];
const bulk = await tornado.createBulkJobs({ jobs: items, format: 'mp4' });
console.log('Accepted:', bulk.job_ids);

const rejected = (bulk.rejected_jobs ?? []).map((position) => items[position]!);
if (rejected.length > 0) {
  const second = await tornado.createBulkJobs({ jobs: rejected, format: 'mp4' });
  console.log('Accepted the second time:', second.job_ids);
}
```

Follow each job with `getJob` or `waitForJob`.

## Webhooks

### Organization endpoints (dashboard), Simple key verification

Accept a delivery only when its `X-Tornado-Webhook-Key` header matches the key shown when you created the endpoint. `verifyWebhookKey` compares in constant time and returns `false` for a missing or repeated header.

```ts
import { createServer } from 'node:http';
import { parseWebhookPayload, verifyWebhookKey } from 'tornado-api';

const seen = new Set<string>(); // use a durable store in production

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    if (!verifyWebhookKey(req.headers, process.env.TORNADO_WEBHOOK_KEY ?? '')) {
      res.writeHead(401).end();
      return;
    }
    const event = parseWebhookPayload(Buffer.concat(chunks));
    if ('event' in event && !seen.has(event.delivery_id)) {
      seen.add(event.delivery_id);
      console.log(event.event, event.data.job_id); // job.completed or job.failed
    }
    res.writeHead(200).end('OK');
  });
}).listen(3000);
```

### Per-job `webhook_url`

Payloads sent to a `webhook_url` given at job creation have a `type` field: `job_processing`, `job_completed`, `job_failed`, `job_warning`, `job_skipped`, `batch_completed` or `progress`. `parseWebhookPayload` returns them typed:

```ts
const event = parseWebhookPayload(rawBody);
if ('type' in event && event.type === 'job_completed') {
  console.log(event.job_id, event.key, event.s3_url);
}
```

When signing is enabled for your key, these deliveries carry `X-Tornado-Signature: t=<unix-seconds>,v1=<hex-hmac>`. This version parses that header (`parseWebhookSignatureHeader`) and checks your replay window (`isWebhookTimestampFresh`), but **does not verify the HMAC**: the public documentation does not yet state the algorithm and the exact signed content. Do not treat a parsed header as a verified request.

Deduplicate deliveries: per-job outcomes by event type and job ID, batch outcomes by event type and batch ID.

## All calls

| Method | Endpoint |
|---|---|
| `createJob(params)` | `POST /jobs` |
| `getJob(jobId)` | `GET /jobs/{id}` |
| `listJobs({ limit, offset, status })` | `GET /jobs` |
| `cancelJob(jobId)` | `DELETE /jobs/{id}` |
| `retryJob(jobId)` | `POST /jobs/{id}/retry` |
| `deleteJobFile(jobId, { storage })` | `DELETE /jobs/{id}/file` |
| `waitForJob(jobId, options)` | polls `GET /jobs/{id}` |
| `createBulkJobs({ jobs, ...options })` | `POST /jobs/bulk` (up to 100 jobs) |
| `getBatch(batchId)` | `GET /batch/{id}` |
| `renameBatchJobs(batchId, renames)` | `PATCH /batch/{id}/jobs` |
| `startBatch(batchId)` | `POST /batch/{id}/start` |
| `waitForBatch(batchId, options)` | polls `GET /batch/{id}` |
| `getMetadata(url)` | `POST /metadata` |
| `isShort(url)` | `POST /is-short` |
| `getSpotifyShowHasVideo(showId)` | `GET /spotify/show/{id}/hasVideo` |
| `getUsage()` | `GET /usage` |

Request and response fields keep the API's names (`job_id`, `s3_url`, `failure_kind`, ...), so the [API reference](https://docs.tornadoapi.io) applies as is. Every method takes a last `options` argument: `{ timeoutMs, maxRetries, signal }`.

Not in this version: the storage and Slack configuration endpoints (`/user/*`).

## Errors

| Class | When |
|---|---|
| `BadRequestError` | 400 |
| `AuthenticationError` | 401 |
| `PermissionDeniedError` | 403 (including Cloudflare's `error code: 1010`) |
| `NotFoundError` | 404 |
| `ConflictError` | 409 |
| `RateLimitError` | 429 |
| `InternalServerError` | 5xx |
| `TornadoAPIError` | any other non-2xx status; base class of the above |
| `TornadoConnectionError`, `TornadoTimeoutError` | no response, or no response in time |
| `TornadoAbortError` | your `AbortSignal` fired |
| `WaitTimeoutError` | `waitForJob` / `waitForBatch` reached `timeoutMs` (`TornadoTimeoutError` if no status was ever received) |

All extend `TornadoError`. A `TornadoAPIError` has `status`, `code` (the `error` field of the body: a stable code such as `budget_paused`, or a sentence, depending on the check), `message`, `body`, `headers` and `retryAfterMs`.

```ts
import { PermissionDeniedError } from 'tornado-api';

try {
  await tornado.createJob({ url });
} catch (error) {
  if (error instanceof PermissionDeniedError && error.code === 'budget_paused') {
    // Monthly budget reached: see error.body.billing_url
  }
  throw error;
}
```

## Retries and timeouts

- Each HTTP attempt has a timeout of `timeoutMs` (default 60 s, response body included).
- Up to `maxRetries` retries (default 3) with a growing, randomised delay (at most 0.5 s, then 1 s, 2 s, ... capped at 8 s). The delay given by `Retry-After`, or by a `retry_after` field in the body, is respected. A delay over 60 s is not waited for: the error is thrown with `retryAfterMs`.
- 429 is retried on every call.
- 5xx is retried on every call except those that create jobs (`createJob`, `createBulkJobs`, `retryJob`). For those, only the 5xx codes the API documents as refusals before acceptance are retried (`internal_error`, `billing_status_unavailable`, `rate_limiter_unavailable`, `credential_encryption_unavailable`). Another 5xx can follow a write whose acknowledgement was lost; resending could create a duplicate job, so the error is thrown and you should check your jobs (`listJobs`) before resubmitting.
- When the API has accepted a creation but the answer is cut or times out, nothing is sent again: the error says that the ID was lost, and `listJobs` finds the job.
- `cancelJob` and `deleteJobFile` can get a 5xx although the API did the work, then a 400 on the retry. `cancelJob` then reads the job once and succeeds if it is `Cancelled`; `deleteJobFile` throws the 5xx, not the misleading 400.
- A network error or a timeout is retried only on calls that are safe to repeat (reads, metadata, batch rename and start).
- Redirects are not followed, so the key is never sent to another location.

## API key safety

The key is sent only in the `x-api-key` header. It is kept in a private field and never appears in `console.log(client)`, `JSON.stringify(client)`, an error message, an error body or error headers; any server text that contains it is scrubbed before use. The SDK does not log anything.

## Development

```bash
npm install
npm test        # builds ESM and CommonJS, then runs node:test against a local mock server
```

The tests never call the real API.

## Content and rights

Only submit content you own, have licensed, or are otherwise authorized to use. A public URL does not grant the right to copy or reuse its content. Use of the API is subject to the [Terms of Service](https://tornadoapi.io/terms) and the [Acceptable Use Policy](https://tornadoapi.io/acceptable-use). Rights holders can report content at [tornadoapi.io/notice-and-takedown](https://tornadoapi.io/notice-and-takedown).

## License

MIT. See [LICENSE](LICENSE).
