// Slack — Update message. Self-contained: only requires @slack/web-api +
// zod. Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { botToken } (a Slack bot token, xoxb-...).
const { WebClient } = require('@slack/web-api');
const { z } = require('zod');

function getClient(credentials) {
  const { botToken } = credentials || {};
  if (!botToken) {
    throw new Error('slack: credentials are required (botToken)');
  }
  return new WebClient(botToken);
}

module.exports = {
  toolkit: 'slack',
  name: 'Update message',
  write: true,
  description: 'Updates the text of a message the bot posted.',
  input: z.object({
    channel: z.string().min(1, 'A channel id is required'),
    ts: z.string().min(1, 'A message ts is required'),
    text: z.string().min(1, 'New text is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.chat.update({ channel: input.channel, ts: input.ts, text: input.text });
    return { channel: res.channel, ts: res.ts };
  },
};
