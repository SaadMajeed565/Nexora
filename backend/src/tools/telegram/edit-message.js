// Telegram — Edit message. Self-contained: only requires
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
  name: 'Edit message',
  write: true,
  description: 'Edits the text of a message the bot sent.',
  input: z.object({
    chatId: z.union([z.string(), z.number()]),
    messageId: z.number().int(),
    text: z.string().min(1, 'New text is required'),
  }),
  run: async (credentials, input) => {
    const bot = getBot(credentials);
    const edited = await bot.editMessageText(input.text, { chat_id: input.chatId, message_id: input.messageId });
    return { edited: true, messageId: input.messageId, chatId: input.chatId };
  },
};
