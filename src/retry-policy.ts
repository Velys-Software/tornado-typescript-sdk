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
 * Every 5xx code the API's retry policy marks as retried (derived from its retry
 * fixture by `retry-policy.test.ts`). On calls that create jobs only a 5xx with one
 * of these codes is retried: the API names the one case where a new job may exist
 * (`job_creation_unavailable`, never retried), while a 5xx without a known code (a
 * proxy page, a lost acknowledgement) could hide one. Resending a code here is safe
 * because the API skips what is done (`batch_partially_started`,
 * `storage_delete_failed`), not because nothing was written.
 */
export const RETRIED_5XX_CODES: ReadonlySet<string> = new Set([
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
