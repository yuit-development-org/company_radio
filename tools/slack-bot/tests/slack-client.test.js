import assert from 'node:assert/strict';
import test from 'node:test';
import { WebClient } from '@slack/web-api';
import { slackClientOptions } from '../src/config.js';

const noop = () => {};
const logger = { debug: noop, info: noop, warn: noop, error: noop, setLevel: noop, getLevel: () => 'error' };

for (const reason of ['invalid_auth', 'token_revoked', 'missing_scope', 'not_in_channel', 'channel_not_found', 'is_archived']) {
  test(`SDKがHTTP 200のok:falseを失敗と扱う: ${reason}`, async () => {
    let calls = 0;
    const client = new WebClient('test-only-not-a-real-token', {
      ...slackClientOptions,
      logger,
      fetch: async () => {
        calls += 1;
        return new Response(JSON.stringify({ ok: false, error: reason }), { headers: { 'content-type': 'application/json' } });
      },
    });
    await assert.rejects(client.chat.postMessage({ channel: 'CTEST', text: 'test' }), (error) => error.data?.error === reason);
    assert.equal(calls, 1);
  });
}

test('SDKは429で待機・自動再送せず利用制限を通知する', async () => {
  let calls = 0;
  const client = new WebClient('test-only-not-a-real-token', {
    ...slackClientOptions,
    logger,
    fetch: async () => {
      calls += 1;
      return new Response('', { status: 429, headers: { 'retry-after': '60' } });
    },
  });
  await assert.rejects(client.chat.postMessage({ channel: 'CTEST', text: 'test' }), (error) => error.code === 'slack_webapi_rate_limited_error');
  assert.equal(calls, 1);
});

test('SDKは通信断と5xxを無条件に再送しない', async () => {
  for (const fail of [async () => { throw new Error('simulated offline'); }, async () => new Response('', { status: 503 })]) {
    let calls = 0;
    const client = new WebClient('test-only-not-a-real-token', {
      ...slackClientOptions,
      logger,
      fetch: async (...args) => { calls += 1; return fail(...args); },
    });
    await assert.rejects(client.chat.postMessage({ channel: 'CTEST', text: 'test' }));
    assert.equal(calls, 1);
  }
});

test('SDKは応答がないリクエストをタイムアウトで中断する', async () => {
  let aborted = false;
  const client = new WebClient('test-only-not-a-real-token', {
    ...slackClientOptions,
    timeout: 10,
    logger,
    fetch: async (_url, { signal }) => new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('abort was not received')), 500);
      const abort = () => {
        aborted = true;
        clearTimeout(timer);
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    }),
  });
  await assert.rejects(client.chat.postMessage({ channel: 'CTEST', text: 'test' }));
  assert.equal(aborted, true);
});
