// Slack — List users. Self-contained: only requires @slack/web-api +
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
  name: 'List users',
  write: false,
  description: 'Lists the users in the Slack workspace.',
  input: z.object({
    limit: z.number().int().min(1).max(1000).optional().default(100),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.users.list({ limit: input.limit });
    const users = (res.members || []).map((u) => ({ id: u.id, name: u.name, realName: u.real_name || null, isBot: !!u.is_bot }));
    return { users, count: users.length };
  },
};
