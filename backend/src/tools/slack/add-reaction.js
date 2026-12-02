// Slack — Add reaction. Self-contained: only requires @slack/web-api +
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
  name: 'Add reaction',
  write: true,
  description: 'Adds an emoji reaction to a Slack message.',
  input: z.object({
    channel: z.string().min(1, 'A channel id is required'),
    timestamp: z.string().min(1, 'A message ts is required'),
    name: z.string().min(1, 'A reaction (emoji) name is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    await client.reactions.add({ channel: input.channel, timestamp: input.timestamp, name: input.name });
    return { added: true, name: input.name };
  },
};
