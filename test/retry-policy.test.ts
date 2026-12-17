import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { NEVER_RETRIED_CODES, PRE_ADMISSION_5XX_CODES, RETRIED_4XX_CODES } from '../src/retry-policy.js';

interface Policy {
  error: string;
  status: number[];
  retry: 'no' | 'after_wait' | 'backoff';
}

// Copy of the API's tests/fixtures/error_retry_policy.json; refresh it when the API adds a code.
const policy: Policy[] = JSON.parse(
  readFileSync(new URL('../../test/fixtures/error_retry_policy.json', import.meta.url), 'utf8'),
);
const sorted = (codes: Iterable<string>) => [...codes].sort();

test('codes never retried are the policy file\'s "no" codes answering 429 or 5xx', () => {
  const expected = policy
    .filter((p) => p.retry === 'no' && p.status.some((s) => s === 429 || s >= 500))
    .map((p) => p.error);
  assert.deepEqual(sorted(NEVER_RETRIED_CODES), sorted(expected));
});

test('5xx retried on job creation are the policy file\'s retryable 5xx codes', () => {
  const expected = policy
    .filter((p) => p.retry !== 'no' && p.status.some((s) => s >= 500))
    .map((p) => p.error);
  assert.deepEqual(sorted(PRE_ADMISSION_5XX_CODES), sorted(expected));
});

test('4xx retried after their wait are the policy file\'s retryable 4xx codes', () => {
  const expected = policy
    .filter((p) => p.retry !== 'no' && p.status.every((s) => s >= 400 && s < 500 && s !== 429))
    .map((p) => p.error);
  assert.deepEqual(sorted(RETRIED_4XX_CODES), sorted(expected));
});
