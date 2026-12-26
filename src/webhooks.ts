/**
 * Webhook helpers.
 *
 * Two delivery families exist (docs: features/webhooks):
 *
 * - Organization endpoints, created in the dashboard. With "Simple key"
 *   verification, accept a request only when its `X-Tornado-Webhook-Key`
 *   header equals the key shown at creation: {@link verifyWebhookKey}.
 * - The per-job `webhook_url`. When signing is enabled for the key, the
 *   request carries `X-Tornado-Signature: t=<unix-seconds>,v1=<hex-hmac>`.
 *   The documentation does not state the HMAC algorithm nor the exact signed
 *   bytes, so this SDK does not compute the HMAC: it only parses the header
 *   ({@link parseWebhookSignatureHeader}) and checks the replay window
 *   ({@link isWebhookTimestampFresh}).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { TornadoError, WebhookVerificationError } from './errors.js';
import type { ClipFile, ContentNotice, FailureKind, JobFailure } from './types.js';

/** Header carrying the Simple key of an organization endpoint. */
export const WEBHOOK_KEY_HEADER = 'X-Tornado-Webhook-Key';

/** Header carrying the signature of a per-job webhook, when signing is enabled. */
export const WEBHOOK_SIGNATURE_HEADER = 'X-Tornado-Signature';

/**
 * Request headers as exposed by `fetch` (`Headers`), Node's `http` module
 * (`req.headers`) or most frameworks (a plain object).
 */
export type HeadersLike =
  | Headers
  | Record<string, string | string[] | undefined | null>;

/**
 * Simple key verification of an organization webhook endpoint.
 *
 * `received` is either the request headers or the value of the
 * `X-Tornado-Webhook-Key` header. Returns `true` only when that value equals
 * `expectedKey`, compared in constant time. A missing header, a repeated
 * header or an empty `expectedKey` returns `false`.
 */
export function verifyWebhookKey(
  received: HeadersLike | string | null | undefined,
  expectedKey: string,
): boolean {
  if (typeof expectedKey !== 'string' || expectedKey.length === 0) return false;
  const value =
    typeof received === 'string' || received == null
      ? received
      : getHeader(received, WEBHOOK_KEY_HEADER);
  if (typeof value !== 'string' || value.length === 0) return false;
  // Hashing first gives equal-length buffers, so the comparison time does not
  // depend on where the values differ nor on their lengths.
  const a = createHash('sha256').update(value, 'utf8').digest();
  const b = createHash('sha256').update(expectedKey, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/** Parsed `X-Tornado-Signature` header. */
export interface WebhookSignatureHeader {
  /** `t`: Unix seconds at which the delivery was signed. */
  timestamp: number;
  /** Every `v1` value, in order (the documented header carries one). Lower-case hex. */
  signatures: string[];
}

/**
 * Parses `X-Tornado-Signature` (`t=<unix-seconds>,v1=<hex-hmac>`).
 * Accepts the headers object or the header value. Throws
 * {@link WebhookVerificationError} when the header is missing or malformed.
 *
 * This does not prove the request is authentic: the HMAC itself still has to
 * be checked, which this SDK version does not do (see the module comment).
 */
export function parseWebhookSignatureHeader(
  header: HeadersLike | string | null | undefined,
): WebhookSignatureHeader {
  const value =
    typeof header === 'string' || header == null ? header : getHeader(header, WEBHOOK_SIGNATURE_HEADER);
  if (typeof value !== 'string' || value.trim() === '') {
    throw new WebhookVerificationError(`Missing ${WEBHOOK_SIGNATURE_HEADER} header.`);
  }
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of value.split(',')) {
    const index = part.indexOf('=');
    if (index <= 0) throw new WebhookVerificationError('Malformed signature header.');
    const name = part.slice(0, index).trim();
    const item = part.slice(index + 1).trim();
    if (name === 't') {
      if (timestamp !== undefined || !/^\d+$/.test(item)) {
        throw new WebhookVerificationError('Malformed signature timestamp.');
      }
      timestamp = Number(item);
    } else if (name === 'v1') {
      if (!/^[0-9a-fA-F]+$/.test(item) || item.length % 2 !== 0) {
        throw new WebhookVerificationError('Malformed v1 signature.');
      }
      signatures.push(item.toLowerCase());
    }
  }
  if (timestamp === undefined) throw new WebhookVerificationError('Signature header has no timestamp.');
  if (signatures.length === 0) throw new WebhookVerificationError('Signature header has no v1 signature.');
  return { timestamp, signatures };
}

/**
 * Replay-window check required by the documentation: `true` when the
 * signature timestamp is within `toleranceSeconds` of now. The window is
 * yours to choose; the documentation does not set one.
 */
export function isWebhookTimestampFresh(
  timestampSeconds: number,
  toleranceSeconds: number,
  nowMs: number = Date.now(),
): boolean {
  if (!Number.isFinite(timestampSeconds) || !(toleranceSeconds >= 0)) return false;
  return Math.abs(nowMs / 1000 - timestampSeconds) <= toleranceSeconds;
}

// ---------------------------------------------------------------------------
// Payloads of the per-job webhook_url family
// ---------------------------------------------------------------------------

/** A worker picked up the job. */
export interface JobProcessingEvent {
  type: 'job_processing';
  job_id: string;
  status: 'processing';
  url: string;
  message: string;
}

/** The job delivered its file. */
export interface JobCompletedEvent {
  type: 'job_completed';
  job_id: string;
  status: 'completed';
  url: string;
  /** Storage key of the file; not a download URL. */
  key: string;
  /** Delivery URL; may be null. */
  s3_url: string | null;
  folder?: string | null;
  title?: string | null;
  description?: string | null;
  release_date?: string | null;
  /** Name of the source channel, when available. */
  channel?: string | null;
  subtitle_key?: string | null;
  subtitle_url?: string | null;
  thumbnail_key?: string | null;
  thumbnail_url?: string | null;
  /** Multi-clip jobs, in request order. */
  clip_files?: ClipFile[];
  /** Present when the file does not start at the beginning of the video. */
  content_notice?: ContentNotice | null;
  /** Present when a requested conversion was not applied. */
  reencoding_notice?: string | null;
}

/** Technical failure (`job_failed`) or content warning (`job_warning`). */
export interface JobFailedEvent {
  type: 'job_failed' | 'job_warning';
  job_id: string;
  status: 'failed' | 'warning';
  url: string;
  error: string;
  failure_kind?: FailureKind | null;
  failure?: JobFailure | null;
}

/** The job was deliberately not processed. */
export interface JobSkippedEvent {
  type: 'job_skipped';
  job_id: string;
  status: 'skipped';
  url: string;
  reason: string;
}

/** Every job of a playlist, channel or show batch is done. */
export interface BatchCompletedEvent {
  type: 'batch_completed';
  batch_id: string;
  status: 'completed' | 'finished';
  show_url: string;
  folder?: string | null;
  total_episodes: number;
  completed_episodes: number;
  /** Includes content warnings. */
  failed_episodes: number;
  skipped_episodes: number;
}

/** Progress update, sent when `enable_progress_webhook` is true. Best effort. */
export interface ProgressEvent {
  type: 'progress';
  job_id: string;
  url: string;
  stage: 'downloading' | 'download_complete' | 'muxing' | 'mux_complete' | 'uploading' | (string & {});
  progress_percent: number;
}

/** Any payload sent to a per-job `webhook_url`. Discriminate on `type`. */
export type JobWebhookEvent =
  | JobProcessingEvent
  | JobCompletedEvent
  | JobFailedEvent
  | JobSkippedEvent
  | BatchCompletedEvent
  | ProgressEvent;

/**
 * Payload sent to an organization endpoint. Job fields are inside `data`.
 * Deduplicate on `delivery_id`.
 */
export interface OrganizationWebhookEvent {
  event: 'job.completed' | 'job.failed' | (string & {});
  delivery_id: string;
  at: string;
  data: { job_id: string; [field: string]: unknown };
}

/**
 * Parses a webhook body (raw bytes or text) into a typed payload. Verify the
 * request first. Per-job payloads have a `type` field, organization payloads
 * an `event` field.
 */
export function parseWebhookPayload(
  rawBody: string | Uint8Array,
): JobWebhookEvent | OrganizationWebhookEvent {
  const text = typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(rawBody);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new TornadoError('Webhook body is not valid JSON.');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TornadoError('Webhook body is not a JSON object.');
  }
  return value as JobWebhookEvent | OrganizationWebhookEvent;
}

function getHeader(headers: HeadersLike, name: string): string | undefined {
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name) ?? undefined;
  }
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() !== wanted) continue;
    // A repeated header is ambiguous: refuse it.
    if (Array.isArray(value)) return value.length === 1 ? value[0] : undefined;
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}
