# Tornado TypeScript SDK reference

Describes version 0.1.1 of the SDK.

This page lists the main types and methods of the SDK. For a guided introduction, read the [README](README.md). For the meaning of every API field, read the [API documentation](https://docs.tornadoapi.io).

## Contents

- [Installation](#installation)
- [Client and options](#client-and-options)
- [Methods](#methods)
- [Job options](#job-options)
- [Job fields](#job-fields)
- [Waiting for completion](#waiting-for-completion)
- [Bulk requests and batches](#bulk-requests-and-batches)
- [Errors](#errors)
- [Retries and timeouts](#retries-and-timeouts)
- [Webhooks](#webhooks)
- [Examples](#examples)
- [Development and tests](#development-and-tests)
- [Publishing](#publishing)

## Installation

```bash
npm install github:Velys-Software/tornado-typescript-sdk#v0.1.1
```

- Imported as `tornado-api`, version 0.1.1.
- Runs on a server: Node.js 18 or later, or a Cloudflare Worker with the `nodejs_compat` flag. Never use it in a web page: that would publish your API key.
- ES module and CommonJS builds, with type declarations.
- No runtime dependency. The package is built from source during installation.

## Client and options

```ts
import { TornadoClient } from 'tornado-api';

const tornado = new TornadoClient({ apiKey: process.env.TORNADO_API_KEY });
```

| Option | Default | Meaning |
|---|---|---|
| `apiKey` | `TORNADO_API_KEY` environment variable | API key, sent in the `x-api-key` header |
| `baseUrl` | `https://api.tornadoapi.io` (`DEFAULT_BASE_URL`) | API base URL |
| `timeoutMs` | `60000` | Timeout of one HTTP attempt |
| `maxRetries` | `3` | Extra attempts after the first one |
| `fetch` | global `fetch` | Custom `fetch` implementation |

`baseUrl`, `timeoutMs` and `maxRetries` are readable on the client. Requests identify themselves with `USER_AGENT` (`tornado-sdk-typescript/0.1.1`).

Every method that sends one request takes a last optional argument, `RequestOptions`: `timeoutMs`, `maxRetries` and `signal` (an `AbortSignal`), for that call only.

## Methods

| Method | Route | Resolves to |
|---|---|---|
| `createJob(params, options?)` | `POST /jobs` | `CreateJobResponse` |
| `getJob(jobId, options?)` | `GET /jobs/{id}` | `Job` |
| `listJobs(params?, options?)` | `GET /jobs` | `ListJobsResponse` |
| `cancelJob(jobId, options?)` | `DELETE /jobs/{id}` | `CancelJobResponse` |
| `retryJob(jobId, options?)` | `POST /jobs/{id}/retry` | `RetryJobResponse` |
| `deleteJobFile(jobId, params?, options?)` | `DELETE /jobs/{id}/file` | `DeleteJobFileResponse` |
| `waitForJob(jobId, options?)` | polls `GET /jobs/{id}` | `Job` |
| `createBulkJobs(params, options?)` | `POST /jobs/bulk` | `CreateBulkJobsResponse` |
| `getBatch(batchId, options?)` | `GET /batch/{id}` | `Batch` |
| `renameBatchJobs(batchId, renames, options?)` | `PATCH /batch/{id}/jobs` | `RenameBatchJobsResponse` |
| `startBatch(batchId, options?)` | `POST /batch/{id}/start` | `StartBatchResponse` |
| `waitForBatch(batchId, options?)` | polls `GET /batch/{id}` | `Batch` |
| `getMetadata(url, options?)` | `POST /metadata` | `Metadata` |
| `isShort(url, options?)` | `POST /is-short` | `IsShortResponse` |
| `getSpotifyShowHasVideo(showId, options?)` | `GET /spotify/show/{id}/hasVideo` | `SpotifyShowHasVideoResponse` |
| `getUsage(options?)` | `GET /usage` | `Usage` |

`listJobs` takes `limit`, `offset` and `status`, a lowercase filter such as `failed` or `cancelled_by_admin`. `deleteJobFile` takes `{ storage }` for a job created with inline storage.

`CreateJobResponse` is a union. Test `'job_id' in response` for a single job. Otherwise it is a batch: `episode_jobs` lists the children of a Spotify show, `video_jobs` those of a playlist or a channel.

The SDK does not manage account settings (saved destinations, notifications); use the dashboard.

## Job options

Parameters keep the names of the API (snake case). `CreateJobParams` requires `url`; `CreateBulkJobsParams` requires `jobs`.

| Option | API field | Bulk | Meaning |
|---|---|---|---|
| `format` | `format` | yes | Output container: `mp4`, `mkv`, `webm`, `mov`, `m4a`, `mp3`, `ogg`, `opus` |
| `video_codec` | `video_codec` | yes | `copy`, `h264`, `h265`, `hevc`, `vp9`, `vp8` |
| `audio_codec` | `audio_codec` | yes | `copy`, `aac`, `opus`, `mp3`, `vorbis` |
| `audio_bitrate` | `audio_bitrate` | yes | Audio bitrate, for example `192k` |
| `video_quality` | `video_quality` | yes | CRF value, 0 to 51 (lower is better); used only when the video codec is not `copy` |
| `quality_preset` | `quality_preset` | yes | `highest`, `high`, `medium`, `low`, `lowest` |
| `max_resolution` | `max_resolution` | yes | `best`, `2160`, `1440`, `1080`, `720`, `480`, `360`, `240`, `144`, `lowest` |
| `filename` | `filename` | per item | Output file name; for bulk, set it on each item |
| `folder` | `folder` | yes | Folder prefix of the delivered file |
| `audio_only` | `audio_only` | yes | Deliver audio only; set the format explicitly |
| `download_subtitles` | `download_subtitles` | yes | Also deliver subtitles |
| `download_thumbnail` | `download_thumbnail` | yes | Also deliver the thumbnail. Do not rely on it for YouTube: the job can complete without one |
| `clip_start` | `clip_start` | yes | Start of a single clip, for example `00:01:30` |
| `clip_end` | `clip_end` | yes | End of a single clip |
| `clips` | `clips` | no | Several clips (1 to 100) from one source; cannot be combined with the single clip fields |
| `live_recording` | `live_recording` | yes | Record a live stream |
| `live_from_start` | `live_from_start` | yes | Record the live stream from its beginning |
| `max_duration` | `max_duration` | yes | Maximum recording time of a live stream, in seconds. On-demand videos are delivered, and billed, in full |
| `wait_for_video` | `wait_for_video` | yes | Wait for a scheduled stream |
| `webhook_url` | `webhook_url` | yes | URL that receives the job notifications |
| `enable_progress_webhook` | `enable_progress_webhook` | no | Also send `progress` notifications |
| `storage` | `storage` | no | Destination credentials for this job only |
| `storage_provider` | `storage_provider` | no | Use a destination saved on your account; exclusive with inline storage |
| `paused` | `paused` | no | Create a Spotify show batch without starting it |
| `cookies` | `cookies` | no | Cookies used for this job, treated as a secret |

`storage` is an object with a `provider` field:

| `provider` | Required fields |
|---|---|
| `s3` | `endpoint`, `bucket`, `region`, `access_key`, `secret_key` |
| `blob` | `account_name`, `container`, and `account_key` or `sas_token` |
| `gcs` | `project_id`, `bucket`, `service_account_json` |
| `oss` | `endpoint`, `bucket`, `access_key_id`, `access_key_secret` |

Each also accepts `folder_prefix` and `base_folder`.

## Job fields

Responses are the JSON objects of the API, typed by interfaces. The main fields of `Job` are:

| Field | Meaning |
|---|---|
| `id` | Job ID |
| `status` | Current status, see [Waiting for completion](#waiting-for-completion) |
| `step` | Processing step while the job runs |
| `s3_url` | Delivery URL of the main file; use it unchanged, query string included. Filled by `getJob` and `waitForJob`, empty in `listJobs` |
| `subtitle_url` | Delivery URL of the subtitles |
| `thumbnail_url` | Delivery URL of the thumbnail |
| `clip_files` | One entry per clip, in request order |
| `content_notice` | Set on a full-video job whose file starts later than the video, because the first part of a live replay could not be retrieved |
| `reencoding_notice` | Set when the file was delivered without the conversion asked for |
| `file_size` | Size of the delivered file, in bytes |
| `error` | Human-readable reason; the text can change |
| `error_type` | `error` or `warning` |
| `failure_kind` | Stable reason code, for example `private` or `geo_blocked` |
| `failure` | Details of the typed failure |
| `title` | Title of the source |
| `batch_id` | Parent batch, if any |
| `requested_quality` | Quality requested |
| `actual_quality` | Quality delivered |
| `created_at` | Creation time (Unix milliseconds) |
| `finished_at` | End time (Unix milliseconds) |
| `webhook_status` | State of the notification delivery |

`Job` also carries timing measurements and the options sent at creation. `listJobs` returns `JobListItem` objects.

## Waiting for completion

`waitForJob` and `waitForBatch` poll until a final status, then resolve, whatever that status is. A failed job does not reject the promise: check `status`.

| Status | Final | Meaning |
|---|---|---|
| `Pending` | no | Queued |
| `Processing` | no | In progress |
| `Completed` | yes | The file was delivered |
| `Failed` | yes | Technical failure, destination refusal or account refusal |
| `Warning` | yes | The content cannot be delivered (private, geo-blocked, and so on) |
| `Skipped` | yes | The job was skipped |
| `Cancelled` | yes | Cancelled through the API |
| `CancelledByAdmin` | yes | Cancelled by Tornado |

| `WaitOptions` field | `waitForJob` | `waitForBatch` |
|---|---|---|
| `pollIntervalMs` | 3000 | 10000 |
| `timeoutMs` | 30 minutes | 2 hours |
| `signal` | none | none |
| `onPoll` | called with each state read | same |

Pass `timeoutMs: Infinity` to wait without a limit. When the time is over, the promise rejects with `WaitTimeoutError`, which carries `last`, the last state read. If no state was ever received, it rejects with `TornadoTimeoutError`. A read in progress at that moment has 5 more seconds to finish.

Helpers: `isTerminalJobStatus(status)`, `isTerminalBatchStatus(status)` and the list `JOB_STATUSES`.

## Bulk requests and batches

A bulk request and a batch are different things:

- A **bulk request** submits 1 to 100 URLs that share the same options. Its `batch_id` groups the jobs, but it cannot be read with `GET /batch/{id}`: follow each returned job ID. The API can accept only part of the list: compare the returned total with the number of URLs you sent. `rejected_jobs` in the response then gives the positions, from 0, of the items to submit again. It is absent when every item was accepted.
- A **batch** is created by the API when the URL of a job is a playlist, a channel or a Spotify show. It has its own status and counters. A video link that also names a playlist (`watch?v=…&list=PL…`) counts as a playlist: every video is downloaded, and each one is billed.

| Batch status | Meaning |
|---|---|
| `paused` | Created with the paused option, not started |
| `processing` | Children are running |
| `completed` | Every child succeeded |
| `finished` | Every child is done, some failed or were skipped |

In `createBulkJobs`, each item of `jobs` is a URL string or `{ url, filename }`.

`waitForBatch` ends when the status is `completed` or `finished`. A paused batch stays `paused` until `startBatch`. `renameBatchJobs` takes a list of `{ job_id, filename }` and works on a paused batch only; its response has `updated` and `errors`.

## Errors

| Class | Raised for |
|---|---|
| `TornadoError` | Base class of every SDK error. Thrown as such when a 2xx response is not JSON |
| `TornadoAPIError` | HTTP error, base of the seven classes below, down to `InternalServerError` |
| `BadRequestError` | 400 |
| `AuthenticationError` | 401 |
| `PermissionDeniedError` | 403 |
| `NotFoundError` | 404 |
| `ConflictError` | 409 |
| `RateLimitError` | 429 |
| `InternalServerError` | 5xx |
| `TornadoConnectionError` | No HTTP response |
| `TornadoTimeoutError` | Attempt timeout; derives from `TornadoConnectionError` |
| `TornadoAbortError` | The `signal` was aborted |
| `WaitTimeoutError` | A wait reached its limit (`TornadoTimeoutError` if no status was ever received) |
| `WebhookVerificationError` | Invalid webhook header |

`parseWebhookPayload` throws a plain `TornadoError` when the body is not a JSON object. Catch `TornadoError`, the base class, to cover both cases.

`TornadoAPIError` has `status`, `code` (the `error` field of the API: a stable code or a sentence, depending on the check), `body`, `headers`, `method`, `path` and `retryAfterMs`.

Branch on the status and on the failure kind, not on the text of the error.

## Retries and timeouts

| Situation | Reads and repeatable calls | `createJob`, `createBulkJobs`, `retryJob` |
|---|---|---|
| 429 | retried | retried |
| 5xx | retried | retried only when the error code states that nothing was created |
| Network error or timeout | retried, except `cancelJob` and `deleteJobFile` | not retried |

The codes accepted for creation calls are `internal_error`, `billing_status_unavailable`, `rate_limiter_unavailable` and `credential_encryption_unavailable`.

The first wait is 250 to 500 ms. It doubles at each attempt, up to 8 seconds. When the API gives a delay (`Retry-After` header, in seconds or as a date, or `retry_after` in the body), the client uses it. A delay above 60 seconds is not waited: the error is thrown with `retryAfterMs`.

When the API accepted a creation but the answer was cut, timed out or could not be read, nothing is sent again. The message of the error says that the ID was lost: find the job with `listJobs`.

`cancelJob` and `deleteJobFile` can get a 5xx although the API did the work, then a 400 on the retry. `cancelJob` then reads the job once and succeeds if it is `Cancelled`. `deleteJobFile` throws the 5xx, not the misleading 400.

Redirects are not followed, so the API key is never sent to another address.

**Before you submit again after an error:** an error without a response does not prove that nothing was created. The API can keep creating jobs, for example for a long channel, after the client gave up. Look at `listJobs` first, because a second submission is downloaded and billed too. The jobs of a batch carry its `batch_id`.

**Large playlists, channels and shows** can take minutes to list. Pass a longer limit to that call, for example `{ timeoutMs: 2 * 60_000 }`. A longer one does not help: beyond about 2 minutes, a gateway can answer 5xx while the batch is still being created.

The end of a wait does not stop the job: it continues on the server. [Cancelling a job](https://docs.tornadoapi.io/api-reference/jobs/cancel) while it downloads is billed for the data already downloaded.

## Webhooks

Tornado has two families of notifications. Endpoints created for an organization in the dashboard use one of two modes, chosen there: a shared key in the `X-Tornado-Webhook-Key` header, or an HMAC signature in `X-Tornado-Signature`. In signature mode the shared key is not sent, so check the mode of your endpoint first. Notifications sent to the `webhook_url` of a job can carry an `X-Tornado-Signature` header of the form `t=<unix-seconds>,v1=<hex-hmac>` when signing is enabled for your key.

| Family | Event | Sent when |
|---|---|---|
| Job (`type`) | `job_processing` | The job started |
| Job | `job_completed` | The file was delivered |
| Job | `job_failed` | The job ended as `Failed` |
| Job | `job_warning` | The job ended as `Warning` |
| Job | `job_skipped` | The job ended as `Skipped` |
| Job | `progress` | The stage changed, only with the progress option |
| Job | `batch_completed` | Every child of a batch is done |
| Organization (`event`) | `job.completed` | A job completed |
| Organization | `job.failed` | A job failed or ended with a warning |

| Export | Role |
|---|---|
| `verifyWebhookKey(received, expectedKey)` | Compares the shared key in constant time. `received` is the header value or a headers object. Returns a boolean |
| `parseWebhookSignatureHeader(...)` | Returns `{ timestamp, signatures }` |
| `isWebhookTimestampFresh(timestamp, toleranceSeconds, nowMs?)` | Checks the age of the timestamp |
| `parseWebhookPayload(raw)` | Returns a `JobWebhookEvent` or an `OrganizationWebhookEvent` |
| `WEBHOOK_KEY_HEADER`, `WEBHOOK_SIGNATURE_HEADER` | Header names |

The SDK parses the signature header but does not compute the HMAC. Compute it on the raw body as described by the signing contract of your key.

Deliveries can be repeated. Deduplicate job events by event type and job ID (batch ID for `batch_completed`), and organization events by `delivery_id`. Answer with a 2xx status quickly and do long work in the background.

## Examples

Create a job and wait for it:

```ts
import { TornadoClient, WaitTimeoutError } from 'tornado-api';

const tornado = new TornadoClient();
const created = await tornado.createJob({ url: 'https://www.youtube.com/watch?v=VIDEO_ID', format: 'mp4', max_resolution: '1080' });

if ('job_id' in created) {
  try {
    const job = await tornado.waitForJob(created.job_id, { timeoutMs: 15 * 60_000 });
    console.log(job.status === 'Completed' ? job.s3_url : job.failure_kind ?? job.error);
  } catch (error) {
    if (!(error instanceof WaitTimeoutError)) throw error;
    console.log('still running');
  }
}
```

Submit several URLs:

```ts
const jobs = ['https://www.youtube.com/watch?v=VIDEO_ID', { url: 'https://www.youtube.com/watch?v=VIDEO_ID_2', filename: 'second' }];
const bulk = await tornado.createBulkJobs({ jobs, folder: 'my-folder' });
console.log(bulk.job_ids);
for (const position of bulk.rejected_jobs ?? []) console.warn('submit again:', jobs[position]);
```

Verify an organization webhook (endpoint in shared key mode):

```ts
import { parseWebhookPayload, verifyWebhookKey, WEBHOOK_KEY_HEADER } from 'tornado-api';

export async function POST(request: Request): Promise<Response> {
  const key = process.env.TORNADO_WEBHOOK_KEY ?? '';
  if (!verifyWebhookKey(request.headers.get(WEBHOOK_KEY_HEADER), key)) {
    return new Response(null, { status: 401 });
  }
  const event = parseWebhookPayload(await request.text());
  console.log(event);
  return new Response(null, { status: 200 });
}
```

## Development and tests

```bash
npm install
npm run typecheck
npm test
```

`npm test` builds the ES module and CommonJS outputs, compiles the tests, then runs `node --test` against a local mock server (`test/server.ts`). It never calls the real API. `test/contract.test.ts` compares the types with the fields and values of the API documentation. GitHub Actions runs the type check and the tests on Node.js 18 and 26.

| File | Content |
|---|---|
| `src/client.ts` | `TornadoClient`, transport, retries, waits |
| `src/types.ts` | Request and response types |
| `src/status.ts` | Status lists and helpers |
| `src/errors.ts` | Error classes |
| `src/webhooks.ts` | Webhook helpers and event types |
| `src/version.ts` | `VERSION` and `USER_AGENT` |
| `src/index.ts` | Public exports |

## Publishing

The SDK is distributed by Git tags, such as `v0.1.1`; the README announces a registry package for later. To prepare a version, change `package.json` and `src/version.ts` together (`test/package.test.ts` checks that they match), run the tests, then create the tag. The `prepare` script builds the package. Only `dist`, the README and the license are included. The repository contains no release automation.
