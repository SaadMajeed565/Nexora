// Slack — Get user. Self-contained: only requires @slack/web-api +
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
  name: 'Get user',
  write: false,
  description: 'Returns one Slack user by id.',
  input: z.object({
    user: z.string().min(1, 'A user id is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.users.info({ user: input.user });
    const u = res.user || {};
    return { id: u.id, name: u.name, realName: u.real_name || null, email: (u.profile && u.profile.email) || null };
  },
};
