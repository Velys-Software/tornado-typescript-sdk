/**
 * Retry policy by API error code. Copied from the API's
 * `tests/fixtures/error_retry_policy.json` (vendored in `test/fixtures/`); the
 * test `retry-policy.test.ts` derives both lists from that copy.
 */

/** Codes never retried, whatever their status (429 or 5xx included). */
export const NEVER_RETRIED_CODES: ReadonlySet<string> = new Set([
  'monthly_job_limit_reached',
  'cancel_loop_detected',
  'job_creation_unavailable',
  'file_ownership_unverifiable',
  'batch_data_missing',
]);

/**
 * 5xx codes worth retrying. They are the only 5xx retried on calls that create
 * jobs: the API answers them before anything is written, and names the one case
 * where a job may exist (`job_creation_unavailable`, never retried). A 5xx
 * without a known code (a proxy page, a lost acknowledgement) is not retried
 * there, because resending could create a duplicate.
 */
export const PRE_ADMISSION_5XX_CODES: ReadonlySet<string> = new Set([
  'billing_status_unavailable',
  'marketplace_unavailable',
  'rate_limiter_unavailable',
  'quota_unavailable',
  'service_busy',
  'credential_encryption_unavailable',
  'storage_destination_unavailable',
  'storage_delete_failed',
  'storage_timeout',
  'batch_partially_started',
  'metadata_timeout',
  'source_unavailable',
  'source_timeout',
  'internal_error',
  'service_unavailable',
]);

/**
 * 4xx the API asks to send again after its wait: the same request, with the
 * same idempotency key, gets the earlier request's answer once it is ready.
 */
export const RETRIED_4XX_CODES: ReadonlySet<string> = new Set(['idempotency_key_in_progress']);
