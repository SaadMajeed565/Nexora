// Zoom — List recordings. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function zoomError(action, res, data) {
  return new Error(`zoom: ${action} failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'zoom',
  name: 'List recordings',
  write: false,
  description: 'Lists cloud recordings of the account owner in a date range.',
  input: z.object({
    from: z.string().optional(),
        to: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const params = new URLSearchParams();
    if (input.from) params.set('from', input.from);
    if (input.to) params.set('to', input.to);
    const qs = params.toString();
    const res = await fetch(`https://api.zoom.us/v2/users/me/recordings${qs ? `?${qs}` : ''}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw zoomError('list recordings', res, data);
    const recordings = (data.meetings || []).map((m) => ({ id: m.id, topic: m.topic || null, startTime: m.start_time || null, recordingCount: m.recording_count || 0 }));
    return { recordings, count: recordings.length };
  },
};
