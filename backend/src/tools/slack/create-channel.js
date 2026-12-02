// Slack — Create channel. Self-contained: only requires @slack/web-api +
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
  name: 'Create channel',
  write: true,
  description: 'Creates a new Slack channel.',
  input: z.object({
    name: z.string().min(1, 'A channel name is required'),
    isPrivate: z.boolean().optional().default(false),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.conversations.create({ name: input.name, is_private: input.isPrivate });
    return { id: res.channel.id, name: res.channel.name };
  },
};
