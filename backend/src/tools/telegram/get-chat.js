// Telegram — Get chat. Self-contained: only requires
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
  name: 'Get chat',
  write: false,
  description: 'Returns information about a Telegram chat.',
  input: z.object({
    chatId: z.union([z.string(), z.number()]),
  }),
  run: async (credentials, input) => {
    const bot = getBot(credentials);
    const chat = await bot.getChat(input.chatId);
    return { id: chat.id, type: chat.type, title: chat.title || null, username: chat.username || null };
  },
};
