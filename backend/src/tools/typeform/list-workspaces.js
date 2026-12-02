// Typeform — List workspaces. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (a Typeform personal access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('typeform: credentials are required (accessToken)');
  }
  return { accessToken };
}

function typeformError(action, res, data) {
  return new Error(`typeform: ${action} failed (${res.status}): ${(data && (data.description || data.code)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'typeform',
  name: 'List workspaces',
  write: false,
  description: 'Lists the Typeform workspaces of the account.',
  input: z.object({}),
  run: async (credentials) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://api.typeform.com/workspaces`, { headers: { Authorization: `Bearer ${accessToken}`, accept: 'application/json', 'Content-Type': 'application/json' }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw typeformError('list workspaces', res, data);
    const workspaces = ((data && data.items) || []).map((w) => ({ id: w.id, name: w.name || null }));
    return { workspaces, count: workspaces.length };
  },
};
