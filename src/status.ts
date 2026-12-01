import type { BatchStatus, JobStatus, TerminalJobStatus } from './types.js';

/** Every documented job status. */
export const JOB_STATUSES: readonly JobStatus[] = Object.freeze([
  'Pending',
  'Processing',
  'Completed',
  'Failed',
  'Warning',
  'Skipped',
  'Cancelled',
  'CancelledByAdmin',
]);

/** Final job statuses. */
export const TERMINAL_JOB_STATUSES: readonly TerminalJobStatus[] = Object.freeze([
  'Completed',
  'Failed',
  'Warning',
  'Skipped',
  'Cancelled',
  'CancelledByAdmin',
]);

/** Final batch statuses. */
export const TERMINAL_BATCH_STATUSES: readonly BatchStatus[] = Object.freeze(['completed', 'finished']);

/**
 * True when the job will not change any more. An undocumented status is
 * treated as not final.
 */
export function isTerminalJobStatus(status: string): status is TerminalJobStatus {
  return (TERMINAL_JOB_STATUSES as readonly string[]).includes(status);
}

/** True when every job of the batch has completed, failed or been skipped. */
export function isTerminalBatchStatus(status: string): boolean {
  return (TERMINAL_BATCH_STATUSES as readonly string[]).includes(status);
}
