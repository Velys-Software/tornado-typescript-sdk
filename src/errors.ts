/**
 * Error classes thrown by the SDK.
 *
 * TornadoError
 * ├── TornadoAPIError            the API answered with a non-2xx status
 * │   ├── BadRequestError        400
 * │   ├── AuthenticationError    401
 * │   ├── PermissionDeniedError  403
 * │   ├── NotFoundError          404
 * │   ├── ConflictError          409
 * │   ├── RateLimitError         429
 * │   └── InternalServerError    5xx
 * ├── TornadoConnectionError     no HTTP response (network failure)
 * │   └── TornadoTimeoutError    the request exceeded its timeout
 * ├── TornadoAbortError          the caller's AbortSignal fired
 * ├── WaitTimeoutError           waitForJob / waitForBatch ran out of time
 * └── WebhookVerificationError   a webhook header could not be parsed
 *
 * No error ever contains the API key: request headers are never attached, and
 * any text coming back from the server is scrubbed of the key before use.
 */

/** Base class of every error thrown by this SDK. */
export class TornadoError extends Error {
  override name = 'TornadoError';
}

/** Details of an HTTP error response, used to build a {@link TornadoAPIError}. */
export interface APIErrorInit {
  status: number;
  /** Parsed JSON body, raw text body, or `null` for an empty body. */
  body: unknown;
  headers: Record<string, string>;
  method: string;
  path: string;
  /** Delay advised by `Retry-After` or by a `retry_after` field in the body. */
  retryAfterMs?: number | undefined;
}

/**
 * The API answered with a non-2xx status.
 *
 * - `status`: the HTTP status code.
 * - `code`: the `error` field of the JSON body. Depending on the check that
 *   refused the request it is either a stable code (`invalid_api_key`,
 *   `rate_limit_exceeded`, `budget_paused`, ...) or a human-readable sentence.
 *   `undefined` when the body is empty or not JSON.
 * - `message`: the `message` field when present, else `error`, else the
 *   plain-text body, else the HTTP status.
 */
export class TornadoAPIError extends TornadoError {
  override name = 'TornadoAPIError';
  readonly status: number;
  readonly code: string | undefined;
  readonly body: unknown;
  readonly headers: Record<string, string>;
  readonly method: string;
  readonly path: string;
  readonly retryAfterMs: number | undefined;

  constructor(init: APIErrorInit, message?: string) {
    const code = extractCode(init.body);
    super(message ?? describe(init.status, code, init.body));
    this.status = init.status;
    this.code = code;
    this.body = init.body;
    this.headers = init.headers;
    this.method = init.method;
    this.path = init.path;
    this.retryAfterMs = init.retryAfterMs;
  }
}

/** 400: malformed request or a parameter the API refused. */
export class BadRequestError extends TornadoAPIError {
  override name = 'BadRequestError';
}

/** 401: missing, invalid or revoked API key. */
export class AuthenticationError extends TornadoAPIError {
  override name = 'AuthenticationError';
}

/**
 * 403: trial expired, key or budget paused, subscription suspended, quota
 * exceeded, IP not allowed, feature not on the plan, or a Cloudflare refusal
 * (`error code: 1010`).
 */
export class PermissionDeniedError extends TornadoAPIError {
  override name = 'PermissionDeniedError';
}

/** 404: the job, batch or show does not exist (or is not yours). */
export class NotFoundError extends TornadoAPIError {
  override name = 'NotFoundError';
}

/** 409: for example a stored file that cannot be proven to belong to the job. */
export class ConflictError extends TornadoAPIError {
  override name = 'ConflictError';
}

/** 429: request rate, server capacity or an account quota reached. */
export class RateLimitError extends TornadoAPIError {
  override name = 'RateLimitError';
}

/** 5xx: server-side or upstream failure. */
export class InternalServerError extends TornadoAPIError {
  override name = 'InternalServerError';
}

/** The request failed before any HTTP response was received. */
export class TornadoConnectionError extends TornadoError {
  override name = 'TornadoConnectionError';
}

/** The request did not complete within its timeout. */
export class TornadoTimeoutError extends TornadoConnectionError {
  override name = 'TornadoTimeoutError';
}

/** The caller aborted the operation through its `AbortSignal`. */
export class TornadoAbortError extends TornadoError {
  override name = 'TornadoAbortError';
}

/**
 * `waitForJob` or `waitForBatch` reached its time limit. The job or batch is
 * NOT cancelled: it keeps running on the server.
 */
export class WaitTimeoutError<T = unknown> extends TornadoError {
  override name = 'WaitTimeoutError';
  /** Job or batch ID that was being waited on. */
  readonly id: string;
  /** Last state observed before giving up. */
  readonly last: T;

  constructor(message: string, id: string, last: T) {
    super(message);
    this.id = id;
    this.last = last;
  }
}

/** A webhook header is missing or does not follow the documented format. */
export class WebhookVerificationError extends TornadoError {
  override name = 'WebhookVerificationError';
}

/** Builds the error subclass that matches an HTTP status. */
export function makeAPIError(init: APIErrorInit, message?: string): TornadoAPIError {
  const { status } = init;
  if (status === 400) return new BadRequestError(init, message);
  if (status === 401) return new AuthenticationError(init, message);
  if (status === 403) return new PermissionDeniedError(init, message);
  if (status === 404) return new NotFoundError(init, message);
  if (status === 409) return new ConflictError(init, message);
  if (status === 429) return new RateLimitError(init, message);
  if (status >= 500) return new InternalServerError(init, message);
  return new TornadoAPIError(init, message);
}

function extractCode(body: unknown): string | undefined {
  if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
    const error = (body as Record<string, unknown>)['error'];
    if (typeof error === 'string' && error.length > 0) return error;
  }
  return undefined;
}

function describe(status: number, code: string | undefined, body: unknown): string {
  let detail: string | undefined;
  if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
    const message = (body as Record<string, unknown>)['message'];
    if (typeof message === 'string' && message.length > 0) {
      detail = code !== undefined && code !== message ? `${code}: ${message}` : message;
    } else {
      detail = code;
    }
  } else if (typeof body === 'string') {
    detail = truncate(body.trim());
  }
  return detail ? `${status} ${detail}` : `${status} (no response body)`;
}

function truncate(text: string): string {
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}
