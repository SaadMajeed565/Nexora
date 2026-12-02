// Discord — Add reaction. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { token } (a bot token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { token } = credentials || {};
  if (!token) {
    throw new Error('discord: credentials are required (token)');
  }
  return { token };
}

async function discordFetch(credentials, path, options) {
  const { token } = getCredentials(credentials);
  const res = await fetch(`https://discord.com/api/v10${path}`, {
    ...(options || {}),
    headers: {
      Authorization: 'Bot ' + token,
      'Content-Type': 'application/json',
      ...((options && options.headers) || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `discord: request failed (${res.status}): ${data.message || 'unknown error'}`
    );
  }
  return data;
}

module.exports = {
  toolkit: 'discord',
  name: 'Add reaction',
  write: true,
  description: 'Adds an emoji reaction to a Discord message.',
  input: z.object({
    channelId: z.string().min(1, 'A channel id is required'),
    messageId: z.string().min(1, 'A message id is required'),
    emoji: z.string().min(1, 'An emoji is required (unicode emoji or name:id for custom emoji)'),
  }),
  run: async (credentials, input) => {
    const { token } = getCredentials(credentials);
    const res = await fetch(`https://discord.com/api/v10/channels/${input.channelId}/messages/${input.messageId}/reactions/${encodeURIComponent(input.emoji)}/@me`, { method: 'PUT', headers: { Authorization: 'Bot ' + token } });
    if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(`discord: add reaction failed (${res.status}): ${data.message || 'unknown error'}`); }
    return { reacted: true, emoji: input.emoji, messageId: input.messageId };
  },
};
