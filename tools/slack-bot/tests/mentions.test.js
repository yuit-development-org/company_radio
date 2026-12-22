import assert from 'node:assert/strict';
import test from 'node:test';
import { createMentionHandler } from '../src/mentions.js';

const allowed = {
  teamId: 'TTEST',
  appId: 'ATEST',
  channelId: 'CTEST',
  userId: 'UTEST',
};

function fixture() {
  const posts = [];
  const errors = [];
  return {
    posts,
    errors,
    args: {
      body: { team_id: 'TTEST', api_app_id: 'ATEST', event_id: 'EVTEST' },
      event: {
        channel: 'CTEST',
        user: 'UTEST',
        text: '<@UBOT>\n操作: 確認',
        ts: '1700000000.000001',
      },
      context: { botUserId: 'UBOT' },
      client: { chat: { postMessage: async (message) => posts.push(message) } },
      logger: { error: (...details) => errors.push(details) },
    },
  };
}

function handler(args) {
  return createMentionHandler({
    allowed,
    now: () => new Date('2026-12-23T03:00:00Z'),
  })(args);
}

test('親投稿に対してスレッド返信し、未実行と明示する', async () => {
  const { args, posts } = fixture();
  await handler(args);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].channel, 'CTEST');
  assert.equal(posts[0].thread_ts, '1700000000.000001');
  assert.equal(posts[0].reply_broadcast, false);
  assert.equal(posts[0].mrkdwn, false);
  assert.match(posts[0].text, /操作: 確認/);
  assert.match(posts[0].text, /まだ設定の確認・変更はしていません/);
});

test('スレッド内の依頼は元の親に返信し、入力不備を案内する', async () => {
  const { args, posts } = fixture();
  args.event.thread_ts = '1699999999.000009';
  args.event.text = '<@UBOT>\n操作: 変更\n時刻: 25:00';
  await handler(args);
  assert.equal(posts[0].thread_ts, '1699999999.000009');
  assert.match(posts[0].text, /適用開始日/);
  assert.match(posts[0].text, /00:00〜23:59/);
});

for (const [section, key, value] of [
  ['body', 'team_id', 'TOTHER'],
  ['body', 'api_app_id', 'AOTHER'],
  ['event', 'channel', 'COTHER'],
  ['event', 'user', 'UOTHER'],
  ['event', 'bot_id', 'BOTHER'],
  ['event', 'subtype', 'message_changed'],
]) {
  test(`許可しない送信元には返信しない: ${key}`, async () => {
    const { args, posts } = fixture();
    args[section][key] = value;
    await handler(args);
    assert.deepEqual(posts, []);
  });
}

test('Bot自身の投稿とBot IDを取得できない状態には返信しない', async () => {
  const self = fixture();
  self.args.context.botUserId = allowed.userId;
  await handler(self.args);
  assert.equal(self.posts.length, 0);
  const missing = fixture();
  missing.args.context.botUserId = undefined;
  await handler(missing.args);
  assert.equal(missing.posts.length, 0);
  assert.equal(missing.errors.length, 1);
});

test('送信エラーでは本文や認証情報をログへ出さず、自動再送しない', async () => {
  const { args, posts, errors } = fixture();
  let attempts = 0;
  args.client.chat.postMessage = async () => {
    attempts += 1;
    throw Object.assign(new Error('private details'), {
      code: 'slack_webapi_platform_error',
    });
  };
  await handler(args);
  assert.equal(attempts, 1);
  assert.equal(posts.length, 0);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(JSON.stringify(errors), /private details|<@UBOT>/);
});

test('許可設定が不足している場合は起動時に失敗する', () => {
  assert.throws(
    () => createMentionHandler({ allowed: {} }),
    /IDが設定されていません/,
  );
});
