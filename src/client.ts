import {
  makeAPIError,
  TornadoAbortError,
  TornadoConnectionError,
  TornadoError,
  TornadoTimeoutError,
  WaitTimeoutError,
  type APIErrorInit,
  type TornadoAPIError,
} from './errors.js';
import { isTerminalBatchStatus, isTerminalJobStatus } from './status.js';
import type {
  Batch,
  BatchRename,
  CancelJobResponse,
  CreateBulkJobsParams,
  CreateBulkJobsResponse,
  CreateJobParams,
  CreateJobResponse,
  DeleteJobFileParams,
  DeleteJobFileResponse,
  IsShortResponse,
  Job,
  ListJobsParams,
  ListJobsResponse,
  Metadata,
  RenameBatchJobsResponse,
  RetryJobResponse,
  SpotifyShowHasVideoResponse,
  StartBatchResponse,
  Usage,
} from './types.js';
import { DEFAULT_BASE_URL, USER_AGENT } from './version.js';

/** Options of {@link TornadoClient}. */
export interface ClientOptions {
  /** API key, sent in the `x-api-key` header. Defaults to the `TORNADO_API_KEY` environment variable. */
  apiKey?: string | undefined;
  /** Default `https://api.tornadoapi.io`. */
  baseUrl?: string | undefined;
  /** Timeout of one HTTP attempt, response body included, in milliseconds. Default 60 000. */
  timeoutMs?: number | undefined;
  /** Retries after the first attempt (429, 5xx, network errors; see the README). Default 3. */
  maxRetries?: number | undefined;
  /** Custom `fetch` implementation. Default: the global `fetch` of Node.js 18+. */
  fetch?: typeof fetch | undefined;
}

/** Per-call overrides. */
export interface RequestOptions {
  /** Timeout of one HTTP attempt, in milliseconds. */
  timeoutMs?: number | undefined;
  /** Retries after the first attempt. `0` disables retries for this call. */
  maxRetries?: number | undefined;
  /** Aborts the call, including any wait between retries. */
  signal?: AbortSignal | undefined;
}

/** Options of {@link TornadoClient.waitForJob} and {@link TornadoClient.waitForBatch}. */
export interface WaitOptions<T> {
  /** Delay between two status reads, in milliseconds. Default 3 000 for jobs, 10 000 for batches. */
  pollIntervalMs?: number | undefined;
  /**
   * Overall limit in milliseconds; `Infinity` waits without limit.
   * Default 30 minutes for jobs, 2 hours for batches. Reaching it throws
   * {@link WaitTimeoutError}, or {@link TornadoTimeoutError} when no status was
   * ever received; the job or batch keeps running on the server. A status read
   * under way has 5 more seconds to finish.
   */
  timeoutMs?: number | undefined;
  /** Aborts the wait. */
  signal?: AbortSignal | undefined;
  /** Called with every state read, including the final one. */
  onPoll?: ((state: T) => void) | undefined;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_BACKOFF_MS = 8_000;
/** A Retry-After longer than this is not waited for: the error is thrown instead. */
const MAX_RETRY_AFTER_MS = 60_000;
/** Largest delay setTimeout accepts; beyond it Node fires after 1 ms. */
const MAX_TIMER_MS = 2_147_483_647;

const JOB_POLL_INTERVAL_MS = 3_000;
const JOB_WAIT_TIMEOUT_MS = 30 * 60_000;
const BATCH_POLL_INTERVAL_MS = 10_000;
const BATCH_WAIT_TIMEOUT_MS = 2 * 60 * 60_000;
/** Time left, once a wait limit is reached, for the status read under way to finish. */
const FINAL_READ_GRACE_MS = 5_000;

/**
 * 5xx codes that errors.mdx documents as refusals before the request is
 * accepted. They are the only 5xx retried on calls that create jobs, because
 * another 5xx (for example a 503 during monthly admission) can follow a write
 * whose acknowledgement was lost, and resending would create a duplicate.
 */
const PRE_ADMISSION_5XX_CODES: ReadonlySet<string> = new Set([
  'internal_error',
  'billing_status_unavailable',
  'rate_limiter_unavailable',
  'credential_encryption_unavailable',
]);

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/**
 * Added to the error of a creation whose 2xx answer could not be read: the
 * caller must not take it for a refusal and send the request again.
 */
const CREATED_ID_LOST =
  ' The API had already accepted the request: the job or batch was created, but its ID was lost. ' +
  'Find it with listJobs() instead of sending the request again.';

interface RequestSpec<T> {
  method: HttpMethod;
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  /** Safe to send again when no response was received (network error, timeout). */
  replayable: boolean;
  /** The call creates jobs: see PRE_ADMISSION_5XX_CODES. */
  createsJobs?: boolean;
  /**
   * Decides the outcome of a 400 received after `first`, a failure of the same
   * call that may have reached the API: the 400 can be the effect of that
   * earlier attempt.
   */
  onRepeated400?: (refusal: TornadoAPIError, first: TornadoError) => Promise<T>;
}

interface RawResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}

/**
 * Client of the Tornado API.
 *
 * ```ts
 * const tornado = new TornadoClient({ apiKey: process.env.TORNADO_API_KEY });
 * const created = await tornado.createJob({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
 * ```
 *
 * The API key is held in a private field: it never appears in
 * `console.log(client)`, `JSON.stringify(client)` or in an error.
 */
export class TornadoClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;

  constructor(options: ClientOptions = {}) {
    const apiKey = options.apiKey ?? readEnv('TORNADO_API_KEY');
    if (typeof apiKey !== 'string' || apiKey.length === 0) {
      throw new TornadoError(
        'Missing API key: pass { apiKey } or set the TORNADO_API_KEY environment variable.',
      );
    }
    if (!/^[\x21-\x7e]+$/.test(apiKey)) {
      // Checked here so that fetch never builds an error message quoting the key.
      throw new TornadoError(
        'The API key contains characters not allowed in an HTTP header (whitespace, line break or non-ASCII).',
      );
    }
    this.#apiKey = apiKey;

    const fetchImpl = options.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
    if (typeof fetchImpl !== 'function') {
      throw new TornadoError('No fetch implementation found: use Node.js 18+ or pass { fetch }.');
    }
    this.#fetch = fetchImpl;

    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
    this.timeoutMs = checkTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 'timeoutMs');
    this.maxRetries = checkRetries(options.maxRetries ?? DEFAULT_MAX_RETRIES);
  }

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------

  /**
   * `POST /jobs`: create a download job.
   *
   * Returns `{ job_id }` for a single video. A Spotify show, a genuine YouTube
   * playlist or a YouTube channel URL creates a batch instead and returns
   * `batch_id` with the list of job IDs.
   *
   * A 5xx is retried only when the API documents it as a refusal before
   * acceptance; otherwise the error is thrown so that a job is never created
   * twice. Check your jobs before resubmitting.
   *
   * Listing a large playlist, channel or show can take minutes. `timeoutMs`
   * gives the call more than the default 60 s, but past about 2 minutes a
   * gateway can answer 5xx while the API still creates the batch. After a 5xx
   * or a timeout, look for the batch before sending the request again: its jobs
   * carry its `batch_id` in {@link listJobs}.
   */
  async createJob(params: CreateJobParams, options?: RequestOptions): Promise<CreateJobResponse> {
    return this.#request(
      { method: 'POST', path: '/jobs', body: params, replayable: false, createsJobs: true },
      options,
    );
  }

  /** `GET /jobs/{id}`: current state of a job. */
  async getJob(jobId: string, options?: RequestOptions): Promise<Job> {
    return this.#request(
      { method: 'GET', path: `/jobs/${segment(jobId, 'jobId')}`, replayable: true },
      options,
    );
  }

  /** `GET /jobs`: one page of jobs, newest first. */
  async listJobs(params: ListJobsParams = {}, options?: RequestOptions): Promise<ListJobsResponse> {
    return this.#request(
      {
        method: 'GET',
        path: '/jobs',
        query: { limit: params.limit, offset: params.offset, status: params.status },
        replayable: true,
      },
      options,
    );
  }

  /**
   * `DELETE /jobs/{id}`: cancel a queued or in-flight job. The record and any
   * delivered file are kept. A job cancelled while downloading is billed for
   * the data already downloaded.
   *
   * When a 5xx is retried and the API then answers 400, the job is read once:
   * if it is `Cancelled`, the first attempt worked and the call succeeds.
   */
  async cancelJob(jobId: string, options?: RequestOptions): Promise<CancelJobResponse> {
    return this.#request(
      {
        method: 'DELETE',
        path: `/jobs/${segment(jobId, 'jobId')}`,
        replayable: false,
        onRepeated400: async (refusal) => {
          const job = await this.getJob(jobId, { ...options, maxRetries: 0 }).catch((error: unknown) => {
            throw error instanceof TornadoAbortError ? error : refusal;
          });
          if (job.status !== 'Cancelled') throw refusal;
          return { message: 'Job cancelled', job_id: jobId, status: 'cancelled' };
        },
      },
      options,
    );
  }

  /**
   * `POST /jobs/{id}/retry`: create a new job from a Failed, Warning or
   * client-Cancelled job. Cookies of the original job are not reused.
   */
  async retryJob(jobId: string, options?: RequestOptions): Promise<RetryJobResponse> {
    return this.#request(
      {
        method: 'POST',
        path: `/jobs/${segment(jobId, 'jobId')}/retry`,
        replayable: false,
        createsJobs: true,
      },
      options,
    );
  }

  /**
   * `DELETE /jobs/{id}/file`: delete the delivered file (or every clip of a
   * multi-clip job). For a job created with inline S3-compatible storage,
   * pass the original `storage` block.
   *
   * When a 5xx is retried and the API then answers 400, the 5xx is thrown: the
   * file may have been deleted by the first attempt.
   */
  async deleteJobFile(
    jobId: string,
    params: DeleteJobFileParams = {},
    options?: RequestOptions,
  ): Promise<DeleteJobFileResponse> {
    return this.#request(
      {
        method: 'DELETE',
        path: `/jobs/${segment(jobId, 'jobId')}/file`,
        body: params.storage === undefined ? undefined : { storage: params.storage },
        replayable: false,
        onRepeated400: async (_refusal, first) => {
          throw first;
        },
      },
      options,
    );
  }

  /**
   * Poll `GET /jobs/{id}` until the job reaches a final status (`Completed`,
   * `Failed`, `Warning`, `Skipped`, `Cancelled`, `CancelledByAdmin`) and
   * return it. It does not throw on `Failed` or `Warning`: check `status`.
   *
   * Throws {@link WaitTimeoutError} after `timeoutMs` (default 30 minutes);
   * the job keeps running on the server.
   */
  async waitForJob(jobId: string, options: WaitOptions<Job> = {}): Promise<Job> {
    segment(jobId, 'jobId');
    return this.#poll(
      'Job',
      jobId,
      (signal) => this.getJob(jobId, { signal }),
      (job) => isTerminalJobStatus(job.status),
      options,
      JOB_POLL_INTERVAL_MS,
      JOB_WAIT_TIMEOUT_MS,
    );
  }

  // -------------------------------------------------------------------------
  // Bulk
  // -------------------------------------------------------------------------

  /**
   * `POST /jobs/bulk`: create up to 100 jobs sharing the same options.
   * Follow each job with `getJob`; the returned `batch_id` is a grouping
   * reference, not a `getBatch` resource. Same 5xx policy as `createJob`.
   */
  async createBulkJobs(
    params: CreateBulkJobsParams,
    options?: RequestOptions,
  ): Promise<CreateBulkJobsResponse> {
    if (!Array.isArray(params?.jobs)) {
      throw new TypeError('params.jobs must be an array of URLs or { url, filename } items.');
    }
    const body = {
      ...params,
      jobs: params.jobs.map((item) => (typeof item === 'string' ? { url: item } : item)),
    };
    return this.#request(
      { method: 'POST', path: '/jobs/bulk', body, replayable: false, createsJobs: true },
      options,
    );
  }

  // -------------------------------------------------------------------------
  // Batches
  // -------------------------------------------------------------------------

  /** `GET /batch/{id}`: progress of a playlist, channel or Spotify show batch. */
  async getBatch(batchId: string, options?: RequestOptions): Promise<Batch> {
    return this.#request(
      { method: 'GET', path: `/batch/${segment(batchId, 'batchId')}`, replayable: true },
      options,
    );
  }

  /**
   * `PATCH /batch/{id}/jobs`: rename jobs of a paused batch. A success can
   * carry per-job errors in `errors`.
   */
  async renameBatchJobs(
    batchId: string,
    renames: BatchRename[],
    options?: RequestOptions,
  ): Promise<RenameBatchJobsResponse> {
    if (!Array.isArray(renames)) {
      throw new TypeError('renames must be an array of { job_id, filename }.');
    }
    return this.#request(
      {
        method: 'PATCH',
        path: `/batch/${segment(batchId, 'batchId')}/jobs`,
        body: { renames },
        replayable: true,
      },
      options,
    );
  }

  /** `POST /batch/{id}/start`: start a paused batch. Safe to repeat. */
  async startBatch(batchId: string, options?: RequestOptions): Promise<StartBatchResponse> {
    return this.#request(
      { method: 'POST', path: `/batch/${segment(batchId, 'batchId')}/start`, replayable: true },
      options,
    );
  }

  /**
   * Poll `GET /batch/{id}` until the batch is `completed` or `finished`.
   * Default limit: 2 hours. Throws {@link WaitTimeoutError} when reached.
   */
  async waitForBatch(batchId: string, options: WaitOptions<Batch> = {}): Promise<Batch> {
    segment(batchId, 'batchId');
    return this.#poll(
      'Batch',
      batchId,
      (signal) => this.getBatch(batchId, { signal }),
      (batch) => isTerminalBatchStatus(batch.status),
      options,
      BATCH_POLL_INTERVAL_MS,
      BATCH_WAIT_TIMEOUT_MS,
    );
  }

  // -------------------------------------------------------------------------
  // Metadata
  // -------------------------------------------------------------------------

  /** `POST /metadata`: source metadata without downloading. */
  async getMetadata(url: string, options?: RequestOptions): Promise<Metadata> {
    return this.#request(
      { method: 'POST', path: '/metadata', body: { url }, replayable: true },
      options,
    );
  }

  /** `POST /is-short`: classify a YouTube URL as `short`, `video` or `live`. */
  async isShort(url: string, options?: RequestOptions): Promise<IsShortResponse> {
    return this.#request(
      { method: 'POST', path: '/is-short', body: { url }, replayable: true },
      options,
    );
  }

  /**
   * `GET /spotify/show/{id}/hasVideo`: whether a Spotify show has at least one
   * video episode. `showId` is the base62 ID of the show URL. A cache miss is
   * billed as 1 MiB of transfer.
   */
  async getSpotifyShowHasVideo(
    showId: string,
    options?: RequestOptions,
  ): Promise<SpotifyShowHasVideoResponse> {
    return this.#request(
      {
        method: 'GET',
        path: `/spotify/show/${segment(showId, 'showId')}/hasVideo`,
        replayable: true,
      },
      options,
    );
  }

  // -------------------------------------------------------------------------
  // Usage
  // -------------------------------------------------------------------------

  /** `GET /usage`: job count, transferred volume and key limits. */
  async getUsage(options?: RequestOptions): Promise<Usage> {
    return this.#request({ method: 'GET', path: '/usage', replayable: true }, options);
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  async #request<T>(spec: RequestSpec<T>, options: RequestOptions = {}): Promise<T> {
    const maxRetries = checkRetries(options.maxRetries ?? this.maxRetries);
    const timeoutMs = checkTimeout(options.timeoutMs ?? this.timeoutMs, 'timeoutMs');
    const { signal } = options;
    /** First failure after which the API may have done the work all the same. */
    let first: TornadoError | undefined;

    for (let attempt = 0; ; attempt++) {
      let raw: RawResponse;
      try {
        raw = await this.#attempt(spec, timeoutMs, signal);
      } catch (error) {
        if (error instanceof TornadoConnectionError && spec.replayable && attempt < maxRetries) {
          first ??= error;
          await sleep(backoffDelay(attempt), signal);
          continue;
        }
        throw error;
      }

      const body = parseBody(raw.text);
      if (raw.status >= 200 && raw.status < 300) {
        if (typeof body === 'string' || body === null) {
          throw new TornadoError(
            `${spec.method} ${spec.path}: expected JSON, got a ${raw.status} response with a non-JSON body.${spec.createsJobs ? CREATED_ID_LOST : ''}`,
          );
        }
        return body as T;
      }

      const init: APIErrorInit = {
        status: raw.status,
        body,
        headers: raw.headers,
        method: spec.method,
        path: spec.path,
        retryAfterMs: retryAfterMs(raw.headers, body),
      };
      if (raw.status >= 300 && raw.status < 400) {
        throw makeAPIError(
          init,
          `${raw.status} redirect: the SDK does not follow redirects, so the API key is never sent to another location. Check baseUrl.`,
        );
      }

      const error = makeAPIError(init);
      if (attempt < maxRetries && shouldRetry(spec, error)) {
        const delay = error.retryAfterMs ?? backoffDelay(attempt);
        if (delay <= MAX_RETRY_AFTER_MS) {
          if (error.status >= 500) first ??= error;
          await sleep(delay, signal);
          continue;
        }
      }
      if (error.status === 400 && first && spec.onRepeated400) return spec.onRepeated400(error, first);
      throw error;
    }
  }

  async #attempt(spec: RequestSpec<unknown>, timeoutMs: number, signal?: AbortSignal): Promise<RawResponse> {
    if (signal?.aborted) throw new TornadoAbortError('The request was aborted.');
    // Before the timer starts: a value that cannot be serialised throws here.
    const body = spec.body === undefined ? undefined : JSON.stringify(spec.body);

    const controller = new AbortController();
    let timedOut = false;
    const timer = timeoutMs <= MAX_TIMER_MS
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;
    const onAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    const headers: Record<string, string> = {
      accept: 'application/json',
      'user-agent': USER_AGENT,
      'x-api-key': this.#apiKey,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';

    // Called as a plain function: edge runtimes reject their own `fetch` when
    // `this` is another object.
    const fetchImpl = this.#fetch;
    let lost = '';
    try {
      const response = await fetchImpl(this.#url(spec), {
        method: spec.method,
        headers,
        body,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (response.ok && spec.createsJobs) lost = CREATED_ID_LOST;
      // Read the body inside the timeout as well.
      const text = await response.text();
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        responseHeaders[name] = this.#redact(value);
      });
      return { status: response.status, headers: responseHeaders, text: this.#redact(text) };
    } catch (error) {
      if (timedOut) {
        throw new TornadoTimeoutError(`${spec.method} ${spec.path} timed out after ${timeoutMs} ms.${lost}`);
      }
      if (signal?.aborted) throw new TornadoAbortError(`The request was aborted.${lost}`);
      // The original error is not attached: only a scrubbed description of it.
      throw new TornadoConnectionError(
        `${spec.method} ${spec.path} failed: ${this.#redact(describeError(error))}${lost && `.${lost}`}`,
      );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  #url(spec: RequestSpec<unknown>): string {
    let url = this.baseUrl + spec.path;
    if (spec.query) {
      const search = new URLSearchParams();
      for (const [name, value] of Object.entries(spec.query)) {
        if (value !== undefined) search.append(name, String(value));
      }
      const qs = search.toString();
      if (qs) url += `?${qs}`;
    }
    return url;
  }

  #redact(text: string): string {
    return text.includes(this.#apiKey) ? text.split(this.#apiKey).join('[REDACTED]') : text;
  }

  async #poll<T extends { status: string }>(
    label: string,
    id: string,
    read: (signal?: AbortSignal) => Promise<T>,
    isDone: (state: T) => boolean,
    options: WaitOptions<T>,
    defaultInterval: number,
    defaultTimeout: number,
  ): Promise<T> {
    const interval = options.pollIntervalMs ?? defaultInterval;
    if (typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0) {
      throw new RangeError('pollIntervalMs must be a positive finite number.');
    }
    const limit = checkTimeout(options.timeoutMs ?? defaultTimeout, 'timeoutMs');
    const { signal, onPoll } = options;
    const stillRunning = (state: T): WaitTimeoutError =>
      new WaitTimeoutError(
        `${label} ${id} is still ${state.status} after ${limit} ms. It keeps running on the server.`,
        id,
        state,
      );

    // A read and its retries can outlast the limit by minutes: they are cut too.
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    let expired = false;
    const timer = limit + FINAL_READ_GRACE_MS <= MAX_TIMER_MS
      ? setTimeout(() => {
          expired = true;
          controller.abort();
        }, limit + FINAL_READ_GRACE_MS)
      : undefined;
    const start = performance.now();
    let last: T | undefined;

    try {
      for (;;) {
        const state = await read(controller.signal);
        last = state;
        onPoll?.(state);
        if (isDone(state)) return state;
        const remaining = limit - (performance.now() - start);
        if (remaining <= 0) throw stillRunning(state);
        await sleep(Math.min(interval, remaining), controller.signal);
      }
    } catch (error) {
      if (!expired || !(error instanceof TornadoAbortError)) throw error;
      if (last !== undefined) throw stillRunning(last);
      throw new TornadoTimeoutError(`${label} ${id}: no status received within ${limit} ms.`);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function shouldRetry(spec: RequestSpec<unknown>, error: TornadoAPIError): boolean {
  if (error.status === 429) return true;
  if (error.status >= 500) {
    return !spec.createsJobs || (error.code !== undefined && PRE_ADMISSION_5XX_CODES.has(error.code));
  }
  return false;
}

/** Growing delay with jitter: 250-500 ms, 500-1000 ms, 1-2 s, ... up to 4-8 s. */
function backoffDelay(attempt: number): number {
  const ceiling = Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_BACKOFF_MS);
  return ceiling / 2 + Math.random() * (ceiling / 2);
}

/** Reads `Retry-After` (seconds or HTTP date), then a numeric `retry_after` body field (seconds). */
function retryAfterMs(headers: Record<string, string>, body: unknown): number | undefined {
  const header = headers['retry-after']?.trim();
  if (header) {
    if (/^\d+(\.\d+)?$/.test(header)) return Number(header) * 1000;
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  if (body !== null && typeof body === 'object') {
    const value = (body as Record<string, unknown>)['retry_after'];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value * 1000;
  }
  return undefined;
}

function parseBody(text: string): unknown {
  if (text.trim() === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TornadoAbortError('The operation was aborted.'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new TornadoAbortError('The operation was aborted.'));
    };
    // A shorter sleep than asked is harmless here: callers poll or retry.
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.min(ms, MAX_TIMER_MS));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function segment(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
  // URL parsing would resolve these, even percent-encoded, to another route.
  if (value === '.' || value === '..') throw new TypeError(`${name} is not a valid ID.`);
  return encodeURIComponent(value);
}

function normalizeBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('baseUrl must be an absolute http(s) URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new TypeError('baseUrl must be an absolute http(s) URL.');
  }
  return value.replace(/\/+$/, '');
}

function checkTimeout(value: number, name: string): number {
  if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive number of milliseconds (Infinity allowed).`);
  }
  return value;
}

function checkRetries(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError('maxRetries must be a non-negative integer.');
  }
  return value;
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    return `${error.message} (${typeof code === 'string' ? `${code}: ` : ''}${cause.message})`;
  }
  return error.message;
}

function readEnv(name: string): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.[name];
}
