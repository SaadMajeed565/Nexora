// Telegram — Get bot info. Self-contained: only requires
// node-telegram-bot-api + zod. Copyable verbatim into a generated agent
// project — no Nexora backend imports, no sibling tool files. Credentials
// are passed in by the caller (from the secrets store); this file never
// reads process.env and never hardcodes a key.
//
// Expected credentials: { botToken } (a bot token from BotFather — free).
const TelegramBot = require('node-telegram-bot-api');
const { z } = require('zod');

function getBot(credentials) {
  const { botToken } = credentials || {};
  if (!botToken) {
    throw new Error('telegram: credentials are required (botToken)');
  }
  return new TelegramBot(botToken, { polling: false });
}

module.exports = {
  toolkit: 'telegram',
  name: 'Get bot info',
  write: false,
  description: 'Returns information about the Telegram bot itself.',
  input: z.object({

  }),
  run: async (credentials, input) => {
    const bot = getBot(credentials);
    const me = await bot.getMe();
    return { id: me.id, username: me.username || null, firstName: me.first_name || null, isBot: !!me.is_bot };
  },
};
