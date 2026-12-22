import assert from 'node:assert/strict';
import test from 'node:test';
import { createMentionHandler } from '../src/mentions.js';

function setup(options = {}) {
  const allowed = {
    teamId: 'TTEST',
    appId: 'ATEST',
    channelId: 'CTEST',
    userId: 'UTEST',
  };
  const posts = [];
  const errors = [];
  const args = {
    body: { team_id: 'TTEST', api_app_id: 'ATEST', event_id: 'EVTEST' },
    event: {
      channel: 'CTEST',
      user: 'UTEST',
      text: '<@UBOT>\n操作: 確認',
      ts: '1700000000.000001',
    },
    context: { botUserId: 'UBOT' },
    client: {
      chat: {
        postMessage: async (message) => {
          posts.push(message);
          return { ok: true };
        },
      },
    },
    logger: { error: (...details) => errors.push(details) },
  };
  const handler = createMentionHandler({
    allowed,
    now: () => new Date('2026-12-23T03:00:00Z'),
    ...options,
  });
  return { allowed, posts, errors, args, handler };
}

for (const [section, key, value] of [
  ['body', 'event_id', undefined],
  ['body', 'event_id', ''],
  ['body', 'event_id', 123],
  ['event', 'ts', undefined],
  ['event', 'ts', 1700000000],
  ['event', 'ts', 'invalid'],
  ['event', 'thread_ts', ''],
  ['event', 'thread_ts', 123],
  ['event', 'thread_ts', 'invalid'],
  ['context', 'botUserId', undefined],
]) {
  test(`不完全な受信データで誤った親投稿を作らない: ${section}.${key}`, async () => {
    const { args, handler, posts, errors } = setup();
    args[section][key] = value;
    await handler(args);
    assert.equal(posts.length, 0);
    assert.equal(errors.length, 1);
  });
}

test('引数や受信構造が欠けても例外や返信を発生させない', async () => {
  const { handler } = setup();
  for (const args of [undefined, null, {}, { body: {} }, { event: {} }])
    await handler(args);
  for (const key of ['body', 'event', 'context', 'client']) {
    const item = setup();
    delete item.args[key];
    await item.handler(item.args);
    assert.equal(item.posts.length, 0);
  }
});

test('ログ機能が欠けていても送信失敗を処理する', async () => {
  const { handler, args } = setup();
  args.logger = undefined;
  args.client.chat.postMessage = async () => {
    throw new Error('offline');
  };
  await handler(args);
});

test('文字列以外の本文は同じスレッドで修正を案内する', async () => {
  for (const value of [undefined, null, {}, 123]) {
    const { handler, args, posts } = setup();
    args.event.text = value;
    await handler(args);
    assert.equal(posts.length, 1);
    assert.match(posts[0].text, /本文を読み取れません/);
  }
});

test('同一イベントの逐次再送と同時再送を1回の返信へまとめる', async () => {
  const { handler, args, posts } = setup();
  await Promise.all([handler(args), handler(args), handler(args)]);
  await handler(args);
  assert.equal(posts.length, 1);
});

test('内容が同じでも別の新規投稿には返信する', async () => {
  const { handler, args, posts } = setup();
  await handler(args);
  await handler({ ...args, body: { ...args.body, event_id: 'EVNEW' } });
  assert.equal(posts.length, 2);
});

test('待機中の通信があっても同一イベントを二重送信しない', async () => {
  const { handler, args } = setup();
  let finish;
  let calls = 0;
  const blocked = new Promise((resolve) => {
    finish = resolve;
  });
  args.client.chat.postMessage = async () => {
    calls += 1;
    await blocked;
  };
  const first = handler(args);
  try {
    await handler(args);
    assert.equal(calls, 1);
  } finally {
    finish();
    await first;
  }
});

for (const reason of [
  'invalid_auth',
  'token_revoked',
  'missing_scope',
  'not_in_channel',
  'channel_not_found',
  'is_archived',
  'ratelimited',
  'request_timeout',
]) {
  test(`返信失敗後に再送イベントで連続送信しない: ${reason}`, async () => {
    const { handler, args, errors } = setup();
    let calls = 0;
    args.client.chat.postMessage = async () => {
      calls += 1;
      throw Object.assign(new Error('sensitive payload'), {
        code: 'slack_webapi_platform_error',
        data: { error: reason, token: 'secret-token' },
      });
    };
    await handler(args);
    await handler(args);
    assert.equal(calls, 1);
    assert.equal(errors[0][1].reason, reason);
    assert.doesNotMatch(
      JSON.stringify(errors),
      /secret-token|sensitive payload/,
    );
  });
}

test('未知の例外値や不正なエラーコードをログに反射しない', async () => {
  for (const failure of [
    null,
    'secret-token',
    { code: '<@USER>', data: { error: 'secret-token' } },
  ]) {
    const { handler, args, errors } = setup();
    args.client.chat.postMessage = async () => {
      throw failure;
    };
    await handler(args);
    assert.equal(errors[0][1].code, 'unknown_error');
    assert.doesNotMatch(JSON.stringify(errors), /secret-token|<@USER>/);
  }
});

test('保持件数の上限は未期限のイベントを追い出さず、期限後に枠を解放する', async () => {
  let clock = Date.parse('2026-12-23T03:00:00Z');
  const { handler, args, posts, errors } = setup({
    now: () => new Date(clock),
    maxEvents: 1,
    retentionMs: 1000,
  });
  await handler(args);
  const next = { ...args, body: { ...args.body, event_id: 'EVNEXT' } };
  await handler(next);
  await handler(args);
  assert.equal(posts.length, 1);
  assert.match(errors[0][0], /上限/);
  clock += 1000;
  await handler(next);
  assert.equal(posts.length, 2);
});

test('後から許可設定を書き換えても別の担当者へ開放されない', async () => {
  const { allowed, handler, args, posts } = setup();
  allowed.userId = 'UOTHER';
  args.event.user = 'UOTHER';
  await handler(args);
  assert.equal(posts.length, 0);
});

test('不正な許可ID・保持設定は起動時に拒否する', () => {
  for (const value of ['', ' ', null, 123, [], '*']) {
    assert.throws(() => setup({ allowed: { teamId: value } }));
  }
  for (const retentionMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => setup({ retentionMs }));
  }
  for (const maxEvents of [0, -1, 1.5, Number.POSITIVE_INFINITY]) {
    assert.throws(() => setup({ maxEvents }));
  }
});

test('時計が不正な場合はSlackへ返信しない', async () => {
  const { handler, args, posts, errors } = setup({
    now: () => new Date('invalid'),
  });
  await handler(args);
  assert.equal(posts.length, 0);
  assert.match(errors[0][0], /現在時刻/);
});
