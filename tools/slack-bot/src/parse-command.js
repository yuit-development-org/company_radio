const fields = ['操作', '間隔', '曜日', '時刻', '適用開始日'];
const operations = ['変更', '確認', '停止', '再開'];
const weekdays = ['日曜', '月曜', '火曜', '水曜', '木曜', '金曜', '土曜'];

export const formatExample = [
  '@radio-bot-dev',
  '操作: 変更',
  '間隔: 2週',
  '曜日: 金曜',
  '時刻: 12:00',
  '適用開始日: YYYY-MM-DD',
].join('\n');

export function parseCommand(text, { botUserId, now = new Date() } = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    return {
      ok: false,
      errors: ['現在時刻を確認できません。Botの設定を確認してください。'],
    };
  }
  if (typeof text !== 'string') {
    return {
      ok: false,
      errors: ['本文を読み取れませんでした。文字で入力してください。'],
    };
  }
  const errors = [];
  const values = new Map();
  if (text.length > 4000) {
    return { ok: false, errors: ['本文は4,000文字以内で送信してください。'] };
  }
  let content = text.trim();
  if (botUserId) {
    const mention = `<@${botUserId}>`;
    if (!content.startsWith(mention)) {
      return {
        ok: false,
        errors: ['最初の行でBotをメンションしてから、内容を書いてください。'],
      };
    }
    content = content.slice(mention.length).trim();
  }

  for (const line of content.split(/\r\n?|\n/).filter((line) => line.trim())) {
    const match = line.trim().match(/^([^:：]+)[:：](.*)$/);
    if (!match) {
      errors.push('「項目名: 値」の形で、1行に1つずつ書いてください。');
      continue;
    }
    const key = match[1].trim();
    const value = match[2].trim();
    if (!fields.includes(key)) {
      errors.push(
        key === 'スケジュールID'
          ? 'スケジュールIDは入力不要です。その行は消して大丈夫です。'
          : '使用できる項目は、操作・間隔・曜日・時刻・適用開始日です。',
      );
      continue;
    }
    if (values.has(key)) errors.push(`「${key}」は1回だけ入力してください。`);
    if (!value) errors.push(`「${key}」が空欄です。内容を入れてください。`);
    values.set(key, value);
  }

  const operation = values.get('操作');
  if (!operation) errors.push('「操作」を入力してください。');
  else if (!operations.includes(operation)) {
    errors.push('操作は「変更・確認・停止・再開」から1つ選んでください。');
  }

  if (operation === '変更') {
    if (!values.has('適用開始日'))
      errors.push('「適用開始日」を入力してください。');
    if (!['間隔', '曜日', '時刻'].some((key) => values.has(key))) {
      errors.push('変えたい「間隔・曜日・時刻」を、1つ以上書いてください。');
    }
  } else if (operations.includes(operation) && values.size > 1) {
    errors.push(`「${operation}」では「操作」だけを入力してください。`);
  }

  const interval = values.get('間隔');
  if (values.has('間隔') && !/^([1-9]|[1-4]\d|5[0-2])週$/.test(interval)) {
    errors.push('間隔は「1週」「2週」のように、1〜52週で入力してください。');
  }
  const weekday = values.get('曜日');
  if (values.has('曜日') && !weekdays.includes(weekday)) {
    errors.push('曜日は「月曜〜日曜」から1つ選んでください。');
  }
  const time = values
    .get('時刻')
    ?.replace(/\s*(?:（日本時間）|\(日本時間\))$/, '')
    .trim();
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time ?? '');
  if (values.has('時刻') && !validTime) {
    errors.push(
      '時刻は「12:00」のように、00:00〜23:59で入力してください（日本時間）。',
    );
  }

  const dateText = values.get('適用開始日');
  let date;
  if (values.has('適用開始日')) {
    const match = dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      const [, year, month, day] = match.map(Number);
      const candidate = new Date(Date.UTC(year, month - 1, day));
      if (
        candidate.getUTCFullYear() === year &&
        candidate.getUTCMonth() === month - 1 &&
        candidate.getUTCDate() === day
      ) {
        date = candidate;
      }
    }
    if (!date) {
      errors.push(
        '適用開始日は実在する日付を「YYYY-MM-DD」で入力してください。',
      );
    } else {
      const today = new Date(now.getTime() + 9 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      if (
        dateText < today ||
        (validTime && new Date(`${dateText}T${time}:00+09:00`) <= now)
      ) {
        errors.push('適用開始日時は現在より後の日本時間にしてください。');
      }
      if (
        weekdays.includes(weekday) &&
        weekdays[date.getUTCDay()] !== weekday
      ) {
        errors.push(
          '曜日と適用開始日が一致していません。どちらかを修正してください。',
        );
      }
    }
  }

  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    command: {
      operation,
      ...(interval ? { intervalWeeks: Number.parseInt(interval, 10) } : {}),
      ...(weekday ? { weekday } : {}),
      ...(time ? { time } : {}),
      ...(dateText ? { effectiveDate: dateText } : {}),
    },
  };
}

export function formatReply(result) {
  if (!result.ok) {
    return [
      'ここを直して、もう一度送ってください。',
      ...result.errors.map((error) => `・${error}`),
      '',
      '書き方の例：',
      formatExample,
      '',
      'メンションはSlackの候補から選び、日付は使いたい日に変えてください。',
      '確認・停止・再開は「操作: 確認」のように、操作だけでOKです。',
      'スケジュールはまだ変わっていません。',
    ].join('\n');
  }
  const { command } = result;
  const lines = ['内容を確認できました！', `操作: ${command.operation}`];
  if (command.intervalWeeks) lines.push(`間隔: ${command.intervalWeeks}週`);
  if (command.weekday) lines.push(`曜日: ${command.weekday}`);
  if (command.time) lines.push(`時刻: ${command.time}（日本時間）`);
  if (command.effectiveDate) lines.push(`適用開始日: ${command.effectiveDate}`);
  if (
    command.operation === '変更' &&
    (!command.intervalWeeks || !command.weekday || !command.time)
  ) {
    lines.push('書いていない項目は、今の設定をそのまま使う指定です。');
  }
  lines.push(
    '',
    '今は入力内容のチェックだけです。まだ設定の確認・変更はしていません。',
  );
  return lines.join('\n');
}
