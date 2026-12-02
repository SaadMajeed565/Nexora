// Zoom — Create meeting. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accountId, clientId, clientSecret } (accountId, clientId and clientSecret of a Zoom Server-to-Server OAuth app).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accountId, clientId, clientSecret } = credentials || {};
  if (!accountId || !clientId || !clientSecret) {
    throw new Error('zoom: credentials are required (accountId, clientId, clientSecret)');
  }
  return { accountId, clientId, clientSecret };
}

async function getAccessToken({ accountId, clientId, clientSecret }) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(
    `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(accountId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}` },
    }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.access_token) {
    throw new Error(
      `zoom: token request failed (${res.status}): ${(data && (data.error_description || data.error)) || 'unknown error'}`
    );
  }
  return data.access_token;
}

module.exports = {
  toolkit: 'zoom',
  name: 'Create meeting',
  write: true,
  description: 'Creates a Zoom meeting for the account owner.',
  input: z.object({
    topic: z.string().min(1, 'A meeting topic is required'),
    startTime: z.string().optional(),
    durationMinutes: z.number().int().positive().optional(),
    timezone: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const res = await fetch('https://api.zoom.us/v2/users/me/meetings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        topic: input.topic,
        type: input.startTime ? 2 : 1,
        ...(input.startTime ? { start_time: input.startTime } : {}),
        ...(input.durationMinutes ? { duration: input.durationMinutes } : {}),
        ...(input.timezone ? { timezone: input.timezone } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zoom: create meeting failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      id: data.id,
      topic: data.topic,
      joinUrl: data.join_url || null,
      startTime: data.start_time || null,
      duration: data.duration || null,
    };
  },
};
