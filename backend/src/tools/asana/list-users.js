// Asana — List users. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (accessToken = Asana personal access token).
const { z } = require('zod');

const BASE_URL = 'https://app.asana.com/api/1.0';
function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('asana: credentials are required (accessToken)');
  }
  return { accessToken };
}

function asanaHeaders(accessToken) {
  return {
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json',
  };
}

function asanaError(data) {
  return (data && data.errors && data.errors[0] && data.errors[0].message) || 'unknown error';
}

module.exports = {
  toolkit: 'asana',
  name: 'List users',
  write: false,
  description: 'Lists users in an Asana workspace.',
  input: z.object({
    workspaceId: z.string().min(1, 'A workspace GID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const params = new URLSearchParams({ workspace: input.workspaceId, opt_fields: 'name,email' });
    const res = await fetch(`${BASE_URL}/users?${params}`, {
      headers: asanaHeaders(accessToken),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`asana: list users failed (${res.status}): ${asanaError(data)}`);
    }
    const users = (data.data || []).map((u) => ({ gid: u.gid, name: u.name, email: u.email || null }));
    return { users, count: users.length };
  },
};
