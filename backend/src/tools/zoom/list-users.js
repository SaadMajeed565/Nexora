// Zoom — List users. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List users',
  write: false,
  description: 'Lists users in the Zoom account (read-only).',
  input: z.object({
    pageSize: z.number().int().min(1).max(300).optional().default(30),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const res = await fetch(`https://api.zoom.us/v2/users?page_size=${input.pageSize}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw zoomError('list users', res, data);
    const users = (data.users || []).map((u) => ({ id: u.id, email: u.email || null, firstName: u.first_name || null, lastName: u.last_name || null, status: u.status || null }));
    return { users, count: users.length };
  },
};
