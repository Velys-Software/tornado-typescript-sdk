// Compares the shipped type declarations with what the API documents (fixtures copied from TornadoAPI).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { DownloadStrategy, FailureDetectedBy, Job } from '../src/index.js';

const root = new URL('../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), 'utf8');
const declarations = read('dist/esm/types.d.ts') + read('dist/esm/webhooks.d.ts');

function fieldsOf(...interfaces: string[]): Set<string> {
  const fields = interfaces.flatMap((name) => {
    const body = new RegExp(`^export interface ${name} \\{\\n([\\s\\S]*?)^\\}`, 'm').exec(declarations)?.[1];
    assert.ok(body, `interface ${name} not found`);
    return [...body.matchAll(/^ {4}(\w+)\??:/gm)].map((match) => match[1]!);
  });
  return new Set(fields);
}

function valuesOf(union: string): string[] {
  const body = new RegExp(`^export type ${union} = ([^;]*);`, 'm').exec(declarations)?.[1];
  assert.ok(body, `type ${union} not found`);
  return [...body.matchAll(/'([^']+)'|"([^"]+)"/g)].map((match) => (match[1] ?? match[2])!);
}

test('every documented response field has a type', () => {
  const documented = JSON.parse(read('test/documented_fields.json')) as Record<string, string[]>;
  const readBy: Record<string, string[]> = {
    job: ['Job'],
    job_list: ['ListJobsResponse', 'JobListItem'],
    create: ['CreateJobSingleResponse', 'CreateJobShowBatchResponse', 'CreateJobPlaylistBatchResponse'],
    bulk: ['CreateBulkJobsResponse'],
    retry: ['RetryJobResponse'],
    batch: ['Batch'],
    cancel: ['CancelJobResponse'],
  };
  assert.deepEqual(Object.keys(readBy), Object.keys(documented).filter((name) => name !== 'source'));
  for (const [response, interfaces] of Object.entries(readBy)) {
    const fields = fieldsOf(...interfaces);
    assert.deepEqual(documented[response]!.filter((field) => !fields.has(field)), [], response);
  }
  const everywhere: Array<[string, string[]]> = [
    ['reencoding_notice', [...readBy['create']!, 'JobCompletedEvent']],
    ['content_notice', ['Job', 'JobListItem', 'JobCompletedEvent']],
  ];
  for (const [field, interfaces] of everywhere) {
    for (const name of interfaces) assert.ok(fieldsOf(name).has(field), `${name}.${field}`);
  }
  assert.deepEqual(
    fieldsOf('ContentNotice'),
    new Set(['code', 'message', 'estimated_start_seconds', 'first_served_segment', 'delivered_seconds', 'source_duration_seconds']),
  );
});

test('the values listed in the types are the ones of the API fixture', () => {
  const { source, ...unions } = JSON.parse(read('test/documented_values.json')) as Record<string, string[]>;
  assert.ok(source);
  for (const [union, values] of Object.entries(unions)) {
    assert.deepEqual(valuesOf(union).sort(), [...values].sort(), union);
  }
});

test('open unions keep accepting any string (checked by the compiler)', () => {
  const anyString: string = 'added by a later API version';
  const job: Pick<Job, 'download_strategy'> = { download_strategy: anyString };
  const strategy: DownloadStrategy = anyString;
  const detectedBy: FailureDetectedBy = anyString;
  assert.deepEqual([job.download_strategy, strategy, detectedBy], [anyString, anyString, anyString]);
});
