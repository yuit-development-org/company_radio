import assert from 'node:assert/strict';
import test from 'node:test';
import { formatReply, parseCommand } from '../src/parse-command.js';

const now = new Date('2026-12-23T03:00:00Z');
const defaults = {
  操作: '変更',
  間隔: '2週',
  曜日: '金曜',
  時刻: '12:00',
  適用開始日: '2027-01-08',
};

function input(overrides = {}) {
  return Object.entries({ ...defaults, ...overrides })
    .filter(([, value]) => value !== null)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
}

test('Slackのメンション・全角コロン・空白・CRLFを解析する', () => {
  const text = `<@UBOT>\r\n ${input().replaceAll(': ', '： ').replaceAll('\n', '\r\n')} `;
  const result = parseCommand(text, { botUserId: 'UBOT', now });
  assert.deepEqual(result, {
    ok: true,
    command: {
      operation: '変更',
      intervalWeeks: 2,
      weekday: '金曜',
      time: '12:00',
      effectiveDate: '2027-01-08',
    },
  });
  const reply = formatReply(result);
  assert.match(reply, /時刻: 12:00（日本時間）/);
  assert.match(reply, /まだ設定の確認・変更はしていません/);
  assert.doesNotMatch(reply, /書いていない項目/);
  assert.doesNotMatch(reply, /変更しました/);
});

for (const operation of ['確認', '停止', '再開']) {
  test(`${operation}は操作だけで検証し、実行済みとは返信しない`, () => {
    const result = parseCommand(`操作: ${operation}`, { now });
    assert.deepEqual(result, { ok: true, command: { operation } });
    assert.match(formatReply(result), /まだ設定の確認・変更はしていません/);
    assert.equal(parseCommand(input({ 操作: operation }), { now }).ok, false);
  });
}

for (const change of ['間隔: 1週', '曜日: 金曜', '時刻: 00:00', '間隔: 52週']) {
  test(`一部項目だけの変更を扱う: ${change}`, () => {
    const result = parseCommand(
      `操作: 変更\n適用開始日: 2027-01-08\n${change}`,
      { now },
    );
    assert.equal(result.ok, true);
    assert.match(formatReply(result), /書いていない項目は、今の設定をそのまま/);
    assert.match(formatReply(result), /まだ設定の確認・変更はしていません/);
  });
}

const invalidCases = [
  ['', /操作/],
  ['操作: 公開', /変更・確認・停止・再開/],
  [input({ 操作: null }), /操作/],
  [input({ 時刻: '' }), /時刻/],
  [input({ 間隔: '0週' }), /間隔/],
  [input({ 間隔: '53週' }), /間隔/],
  [input({ 間隔: '隔週' }), /間隔/],
  [input({ 曜日: 'Friday' }), /曜日/],
  [input({ 曜日: '土曜' }), /一致/],
  [input({ 時刻: '24:00' }), /時刻/],
  [input({ 時刻: '12:60' }), /時刻/],
  [input({ 時刻: '9:00' }), /時刻/],
  [input({ 適用開始日: '2027-02-29' }), /実在/],
  [input({ 適用開始日: '2027-04-31' }), /実在/],
  [input({ 適用開始日: '2027/01/08' }), /YYYY-MM-DD/],
  [input({ 適用開始日: '2026-12-18' }), /現在より後/],
  [input({ 適用開始日: null }), /適用開始日/],
  ['操作: 変更\n適用開始日: 2027-01-08', /1つ以上/],
  [`${input()}\n時刻: 15:00`, /1回だけ/],
  [`${input()}\nスケジュールID: S-001`, /入力不要/],
  [`${input()}\nコマンド: rm`, /使用できる項目/],
  ['操作 変更', /項目名: 値/],
];

for (const [text, expected] of invalidCases) {
  test(`不正入力を修正案内にする: ${JSON.stringify(text)}`, () => {
    const result = parseCommand(text, { now });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), expected);
    const reply = formatReply(result);
    assert.match(reply, /スケジュールはまだ変わっていません/);
    assert.match(reply, /書き方の例/);
  });
}

test('閏年の実在日と時刻の上限を受け付ける', () => {
  const result = parseCommand(
    input({ 適用開始日: '2028-02-29', 曜日: '火曜', 時刻: '23:59' }),
    { now },
  );
  assert.equal(result.ok, true);
});

test('日本時間の補足付き時刻をHH:mmへ正規化する', () => {
  for (const time of [
    '12:00（日本時間）',
    '12:00 （日本時間）',
    '12:00(日本時間)',
    '12:00 (日本時間)',
  ]) {
    const result = parseCommand(input({ 時刻: time }), { now });
    assert.equal(result.ok, true);
    assert.equal(result.command.time, '12:00');
  }
});

test('補足があっても不正時刻や別のタイムゾーンは受け付けない', () => {
  for (const time of [
    '25:00（日本時間）',
    '24:00 (日本時間)',
    '12:60（日本時間）',
    '12:00（UTC）',
    '12:00 日本時間',
    '12:00（日本時間）追加文',
  ]) {
    const result = parseCommand(input({ 時刻: time }), { now });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /時刻/);
  }
});

test('日本時間の補足付き時刻も未来日時の検証を行う', () => {
  const result = parseCommand(
    input({
      適用開始日: '2026-12-23',
      曜日: '水曜',
      時刻: '12:00（日本時間）',
    }),
    { now },
  );
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /現在より後/);
});

test('同日の過去・現在を拒否し、未来の日本時間を受け付ける', () => {
  for (const time of ['11:59', '12:00', '12:01']) {
    const result = parseCommand(
      input({ 適用開始日: '2026-12-23', 曜日: '水曜', 時刻: time }),
      { now },
    );
    assert.equal(result.ok, time === '12:01');
  }
});

test('UTCの日付ではなく日本時間の日付で過去日を拒否する', () => {
  const result = parseCommand(
    '操作: 変更\n曜日: 水曜\n適用開始日: 2026-12-23',
    {
      now: new Date('2026-12-23T15:00:00Z'),
    },
  );
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /現在より後/);
});

test('時刻未指定では現行設定との照合を済ませたように表示しない', () => {
  const result = parseCommand('操作: 変更\n間隔: 2週\n適用開始日: 2026-12-23', {
    now,
  });
  assert.equal(result.ok, true);
  assert.match(formatReply(result), /まだ設定の確認・変更はしていません/);
});

test('別Botのメンションや過大な本文を拒否する', () => {
  assert.equal(
    parseCommand(`<@UOTHER>\n${input()}`, { botUserId: 'UBOT', now }).ok,
    false,
  );
  assert.equal(parseCommand('x'.repeat(4001), { now }).ok, false);
});
