import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  isWebhookTimestampFresh,
  parseWebhookPayload,
  parseWebhookSignatureHeader,
  TornadoError,
  verifyWebhookKey,
  WEBHOOK_KEY_HEADER,
  WebhookVerificationError,
  type JobWebhookEvent,
} from '../src/index.js';

const KEY = 'whk_test_FAKE_0123456789';

describe('verifyWebhookKey', () => {
  test('accepts the matching key from a value, a Node headers object or a fetch Headers', () => {
    assert.equal(verifyWebhookKey(KEY, KEY), true);
    assert.equal(verifyWebhookKey({ 'x-tornado-webhook-key': KEY, 'content-type': 'application/json' }, KEY), true);
    assert.equal(verifyWebhookKey({ 'X-Tornado-Webhook-Key': KEY }, KEY), true);
    assert.equal(verifyWebhookKey(new Headers({ [WEBHOOK_KEY_HEADER]: KEY }), KEY), true);
    assert.equal(verifyWebhookKey({ 'x-tornado-webhook-key': [KEY] }, KEY), true);
  });

  test('rejects a wrong, missing, repeated or empty key', () => {
    assert.equal(verifyWebhookKey(`${KEY}x`, KEY), false);
    assert.equal(verifyWebhookKey(KEY.slice(0, -1), KEY), false);
    assert.equal(verifyWebhookKey('', KEY), false);
    assert.equal(verifyWebhookKey(undefined, KEY), false);
    assert.equal(verifyWebhookKey(null, KEY), false);
    assert.equal(verifyWebhookKey({}, KEY), false);
    assert.equal(verifyWebhookKey({ 'x-tornado-webhook-key': [KEY, KEY] }, KEY), false);
    assert.equal(verifyWebhookKey(new Headers([['x-tornado-webhook-key', KEY], ['x-tornado-webhook-key', KEY]]), KEY), false);
    assert.equal(verifyWebhookKey(KEY, ''), false);
    assert.equal(verifyWebhookKey('', ''), false);
  });
});

describe('X-Tornado-Signature header', () => {
  test('parses t and v1 from the value or from headers', () => {
    assert.deepEqual(parseWebhookSignatureHeader('t=1767225600,v1=abcdef0123'), {
      timestamp: 1767225600,
      signatures: ['abcdef0123'],
    });
    assert.deepEqual(parseWebhookSignatureHeader(' t=1 , v1=AB , v1=cd '), { timestamp: 1, signatures: ['ab', 'cd'] });
    assert.deepEqual(parseWebhookSignatureHeader({ 'x-tornado-signature': 't=5,v1=00ff' }), { timestamp: 5, signatures: ['00ff'] });
    assert.deepEqual(parseWebhookSignatureHeader(new Headers({ 'X-Tornado-Signature': 't=5,v1=00ff' })).timestamp, 5);
  });

  test('throws WebhookVerificationError on a missing or malformed header', () => {
    for (const bad of [undefined, '', 'v1=abcd', 't=12', 't=abc,v1=abcd', 't=1,v1=xyz', 't=1,v1=abc', 't=1,t=2,v1=ab', 'garbage']) {
      assert.throws(() => parseWebhookSignatureHeader(bad), WebhookVerificationError, String(bad));
    }
    assert.throws(() => parseWebhookSignatureHeader({}), WebhookVerificationError);
  });

  test('isWebhookTimestampFresh applies the replay window you choose', () => {
    const now = 1_767_225_600_000;
    assert.equal(isWebhookTimestampFresh(1_767_225_600, 300, now), true);
    assert.equal(isWebhookTimestampFresh(1_767_225_600 - 300, 300, now), true);
    assert.equal(isWebhookTimestampFresh(1_767_225_600 - 301, 300, now), false);
    assert.equal(isWebhookTimestampFresh(1_767_225_600 + 301, 300, now), false);
    assert.equal(isWebhookTimestampFresh(Number.NaN, 300, now), false);
    assert.equal(isWebhookTimestampFresh(1_767_225_600, -1, now), false);
  });
});

describe('parseWebhookPayload', () => {
  test('parses text or bytes into the documented payloads', () => {
    const completed = {
      type: 'job_completed',
      job_id: 'j1',
      status: 'completed',
      url: 'https://youtube.com/watch?v=x',
      key: 'videos/my-video.mp4',
      s3_url: null,
      title: 'My Video Title',
      channel: 'My Channel',
      content_notice: { code: 'beginning_unavailable', message: 'm', estimated_start_seconds: 12.5, first_served_segment: 3 },
    };
    const event = parseWebhookPayload(new TextEncoder().encode(JSON.stringify(completed)));
    assert.ok('type' in event);
    const typed: JobWebhookEvent = event;
    if (typed.type === 'job_completed') {
      assert.equal(typed.key, 'videos/my-video.mp4');
      assert.equal(typed.channel, 'My Channel');
      assert.equal(typed.content_notice?.first_served_segment, 3);
    } else assert.fail('expected job_completed');

    const org = parseWebhookPayload('{"event":"job.completed","delivery_id":"d1","at":"2026-01-01T00:00:00Z","data":{"job_id":"j1"}}');
    assert.ok('event' in org);
    assert.equal(org.data.job_id, 'j1');
  });

  test('refuses a body that is not a JSON object', () => {
    for (const bad of ['', 'not json', '[]', 'null', '42']) {
      assert.throws(() => parseWebhookPayload(bad), TornadoError, bad);
    }
  });
});
