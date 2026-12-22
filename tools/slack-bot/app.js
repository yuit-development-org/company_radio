import { App } from '@slack/bolt';
import { allowedSource, slackClientOptions } from './src/config.js';
import { createMentionHandler } from './src/mentions.js';

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  socketMode: true,
  appToken: process.env.SLACK_APP_TOKEN,
  clientOptions: slackClientOptions,
});

app.event('app_mention', createMentionHandler({ allowed: allowedSource }));

(async () => {
  await app.start();

  app.logger.info('⚡️ Bolt app is running!');
})();
