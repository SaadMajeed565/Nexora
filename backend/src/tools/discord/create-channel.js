// Discord — Create channel. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create channel',
  write: true,
  description: 'Creates a text channel in a Discord server (guild).',
  input: z.object({
    guildId: z.string().min(1, 'A guild id is required'),
    name: z.string().min(1, 'A channel name is required'),
    topic: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const data = await discordFetch(credentials, `/guilds/${input.guildId}/channels`, { method: 'POST', body: JSON.stringify({ name: input.name, type: 0, ...(input.topic ? { topic: input.topic } : {}) }) });
    return { channelId: data.id, name: data.name, guildId: input.guildId };
  },
};
