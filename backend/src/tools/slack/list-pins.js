// Slack — List pins. Self-contained: only requires @slack/web-api +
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
  name: 'List pins',
  write: false,
  description: 'Lists the pinned messages in a Slack channel.',
  input: z.object({
    channel: z.string().min(1, 'A channel id is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.pins.list({ channel: input.channel });
    const pins = (res.items || []).map((p) => ({ type: p.type, created: p.created, message: p.message ? { user: p.message.user, text: p.message.text, ts: p.message.ts } : null }));
    return { pins, count: pins.length };
  },
};
