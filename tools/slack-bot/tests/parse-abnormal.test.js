import assert from 'node:assert/strict';
import test from 'node:test';
import { formatReply, parseCommand } from '../src/parse-command.js';

const now = new Date('2026-12-23T03:00:00Z');
const fields = {
  操作: '変更',
  間隔: '2週',
  曜日: '金曜',
  時刻: '12:00',
  適用開始日: '2027-01-08',
};
function text(overrides = {}) {
  return Object.entries({ ...fields, ...overrides })
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
}

const cases = [
  ['間隔', '-1週'],
  ['間隔', '1.5週'],
  ['間隔', '01週'],
  ['間隔', '2'],
  ['間隔', '２週'],
  ['曜日', '金曜日'],
  ['曜日', 'fri'],
  ['曜日', '金曜 土曜'],
  ['時刻', '0:00'],
  ['時刻', '12:0'],
  ['時刻', '12:00:00'],
  ['時刻', '-1:00'],
  ['時刻', '１２:００'],
  ['時刻', '12：00'],
  ['時刻', 'NaN'],
  ['時刻', '12:00+09:00'],
  ['時刻', '12:00(JST)'],
  ['時刻', '12:00（日本時間)'],
  ['時刻', '(日本時間)'],
  ['時刻', '12:00（日本時間）（日本時間）'],
  ['時刻', '12:00（UTC）'],
  ['適用開始日', '2027-00-08'],
  ['適用開始日', '2027-13-08'],
  ['適用開始日', '2027-01-00'],
  ['適用開始日', '2027-01-32'],
  ['適用開始日', '2027-02-30'],
  ['適用開始日', '2100-02-29'],
  ['適用開始日', '2027-1-8'],
  ['適用開始日', '20270108'],
  ['適用開始日', '10000-01-01'],
  ['適用開始日', '2027-01-08T12:00:00'],
  ['適用開始日', '0000-01-01'],
  ['操作', '変更; echo hello'],
  ['操作', '変更 確認'],
  ['操作', ''],
];
for (const [key, value] of cases) {
  test(`値の異常を拒否: ${key}=${value}`, () => {
    const result = parseCommand(text({ [key]: value }), { now });
    assert.equal(result.ok, false);
    assert.equal('command' in result, false);
    assert.match(formatReply(result), /まだ変わっていません/);
  });
}

for (const key of Object.keys(fields)) {
  test(`空欄・空白・重複を拒否: ${key}`, () => {
    for (const value of ['', ' ', '\t']) {
      assert.equal(parseCommand(text({ [key]: value }), { now }).ok, false);
    }
    const duplicate = parseCommand(`${text()}\n${key}：${fields[key]}`, {
      now,
    });
    assert.equal(duplicate.ok, false);
    assert.match(duplicate.errors.join('\n'), /1回だけ/);
  });
}

for (const body of [undefined, null, 123, {}, [], false]) {
  test(`文字列以外の本文を安全に拒否: ${JSON.stringify(body)}`, () => {
    assert.equal(parseCommand(body, { now }).ok, false);
  });
}

test('本文長4,000文字の境界と空白による超過を検証する', () => {
  const content = '操作: 確認';
  assert.equal(parseCommand(content.padEnd(4000), { now }).ok, true);
  assert.equal(parseCommand(content.padEnd(4001), { now }).ok, false);
  assert.equal(parseCommand(' '.repeat(4001), { now }).ok, false);
});

test('本文の改行形式を変えても同じ内容になる', () => {
  const expected = parseCommand(text(), { now });
  for (const newline of ['\n', '\r\n', '\r']) {
    const content = `\n${text().replaceAll('\n', newline)}\n\n`;
    assert.deepEqual(parseCommand(content, { now }), expected);
  }
});

test('未知の項目や埋め込まれた指示を実行せず返信へ反射しない', () => {
  for (const extra of [
    '__proto__: polluted',
    'constructor: value',
    '<!channel>: <@UOTHER>',
    '説明: https://example.com/secret',
  ]) {
    const result = parseCommand(`${text()}\n${extra}`, { now });
    assert.equal(result.ok, false);
    assert.doesNotMatch(
      formatReply(result),
      /polluted|<!channel>|<@UOTHER>|example.com/,
    );
  }
});

test('メンションの位置・対象が不正なら拒否する', () => {
  for (const content of [
    text(),
    `hello <@UBOT>\n${text()}`,
    `<@UOTHER>\n${text()}`,
    `<@UBOT>\n<@UBOT>\n${text()}`,
  ]) {
    assert.equal(parseCommand(content, { botUserId: 'UBOT', now }).ok, false);
  }
  assert.equal(parseCommand('<@UBOT>', { botUserId: 'UBOT', now }).ok, false);
});

test('全曜日の日付照合と00:00境界を検証する', () => {
  for (const [date, weekday] of [
    ['2027-01-03', '日曜'],
    ['2027-01-04', '月曜'],
    ['2027-01-05', '火曜'],
    ['2027-01-06', '水曜'],
    ['2027-01-07', '木曜'],
    ['2027-01-08', '金曜'],
    ['2027-01-09', '土曜'],
  ]) {
    assert.equal(
      parseCommand(text({ 適用開始日: date, 曜日: weekday, 時刻: '00:00' }), {
        now,
      }).ok,
      true,
    );
    assert.equal(
      parseCommand(text({ 適用開始日: date, 曜日: weekday, 時刻: '24:00' }), {
        now,
      }).ok,
      false,
    );
  }
});

test('日本時間の年越し・日付境界・分の境界を検証する', () => {
  const clock = new Date('2026-12-31T15:00:00Z');
  assert.equal(
    parseCommand(
      text({ 適用開始日: '2026-12-31', 曜日: '木曜', 時刻: '23:59' }),
      { now: clock },
    ).ok,
    false,
  );
  assert.equal(
    parseCommand(text({ 適用開始日: '2027-01-01', 時刻: '00:00' }), {
      now: clock,
    }).ok,
    false,
  );
  assert.equal(
    parseCommand(text({ 適用開始日: '2027-01-01', 時刻: '00:01' }), {
      now: clock,
    }).ok,
    true,
  );
});

test('不正な現在時刻は成功扱いにしない', () => {
  for (const clock of [new Date('invalid'), null, '2026-12-23']) {
    const result = parseCommand(text(), { now: clock });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /現在時刻/);
  }
});
