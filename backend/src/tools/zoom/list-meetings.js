// Zoom — List meetings. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List meetings',
  write: false,
  description: 'Lists scheduled Zoom meetings for the account owner.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const params = new URLSearchParams({
      type: 'scheduled',
      page_size: String(input.limit),
    });
    const res = await fetch(`https://api.zoom.us/v2/users/me/meetings?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zoom: list meetings failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    const meetings = (data.meetings || []).map((m) => ({
      id: m.id,
      topic: m.topic,
      startTime: m.start_time || null,
      duration: m.duration || null,
    }));
    return { meetings, count: meetings.length };
  },
};
