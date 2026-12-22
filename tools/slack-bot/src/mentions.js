import { formatReply, parseCommand } from './parse-command.js';

export function createMentionHandler({
  allowed,
  now = () => new Date(),
  retentionMs = 600000,
  maxEvents = 1000,
}) {
  const patterns = {
    teamId: /^T[A-Z0-9]+$/,
    appId: /^A[A-Z0-9]+$/,
    channelId: /^[CG][A-Z0-9]+$/,
    userId: /^[UW][A-Z0-9]+$/,
  };
  if (
    !Object.entries(patterns).every(
      ([key, pattern]) =>
        typeof allowed?.[key] === 'string' && pattern.test(allowed[key]),
    )
  ) {
    throw new Error('受信を許可するIDが設定されていません。');
  }
  if (
    !Number.isFinite(retentionMs) ||
    retentionMs <= 0 ||
    !Number.isInteger(maxEvents) ||
    maxEvents < 1
  ) {
    throw new Error('イベントの保持上限が不正です。');
  }
  const source = Object.freeze({ ...allowed });
  const receivedEvents = new Map();
  return async (args) => {
    const { body, event, context, client, logger } = args ?? {};
    if (
      body?.team_id !== source.teamId ||
      body?.api_app_id !== source.appId ||
      event?.channel !== source.channelId ||
      event?.user !== source.userId ||
      event.bot_id ||
      event.subtype ||
      event.user === context?.botUserId
    ) {
      return;
    }
    const threadTs = event.thread_ts ?? event.ts;
    if (
      !context?.botUserId ||
      typeof body.event_id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(body.event_id) ||
      typeof event.ts !== 'string' ||
      !/^\d+\.\d{6}$/.test(event.ts) ||
      typeof threadTs !== 'string' ||
      !/^\d+\.\d{6}$/.test(threadTs) ||
      typeof client?.chat?.postMessage !== 'function'
    ) {
      logger?.error?.('受信情報が不足しているため返信を中止しました。');
      return;
    }
    const receivedAt = now();
    if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) {
      logger?.error?.('現在時刻を取得できないため返信を中止しました。');
      return;
    }
    const currentTime = receivedAt.getTime();
    for (const [id, expiresAt] of receivedEvents) {
      if (expiresAt <= currentTime) receivedEvents.delete(id);
    }
    if (receivedEvents.has(body.event_id)) return;
    if (receivedEvents.size >= maxEvents) {
      logger?.error?.('受信数が上限に達したため返信を中止しました。');
      return;
    }
    receivedEvents.set(body.event_id, currentTime + retentionMs);
    const result = parseCommand(event.text, {
      botUserId: context.botUserId,
      now: receivedAt,
    });
    try {
      await client.chat.postMessage({
        channel: event.channel,
        thread_ts: threadTs,
        reply_broadcast: false,
        mrkdwn: false,
        unfurl_links: false,
        unfurl_media: false,
        text: formatReply(result),
      });
    } catch (error) {
      logger?.error?.('入力確認の返信に失敗しました。', {
        eventId: body.event_id,
        code:
          typeof error?.code === 'string' && /^[a-z_]+$/.test(error.code)
            ? error.code
            : 'unknown_error',
        reason:
          typeof error?.data?.error === 'string' &&
          /^[a-z_]+$/.test(error.data.error)
            ? error.data.error
            : 'unknown_error',
      });
    }
  };
}
