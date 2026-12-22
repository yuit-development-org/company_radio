export const allowedSource = Object.freeze({
  teamId: 'T0BKUM14WSY',
  appId: 'A0CUH1TQPB7',
  channelId: 'C0CU3HBLJE6',
  userId: 'U0BKR0CDQDQ',
});

export const slackClientOptions = {
  retryConfig: { retries: 0 },
  rejectRateLimitedCalls: true,
  timeout: 10000,
};
