// Discord — List members. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List members',
  write: false,
  description: 'Lists members of a Discord server (guild).',
  input: z.object({
    guildId: z.string().min(1, 'A guild id is required'),
    limit: z.number().int().min(1).max(1000).optional().default(100),
  }),
  run: async (credentials, input) => {
    const data = await discordFetch(credentials, `/guilds/${input.guildId}/members?limit=${input.limit}`, { method: 'GET' });
    const members = (Array.isArray(data) ? data : []).map((m) => ({ userId: m.user ? m.user.id : null, username: m.user ? m.user.username : null, nick: m.nick || null }));
    return { members, count: members.length };
  },
};
