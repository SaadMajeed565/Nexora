// Square — List locations. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, sandbox } (sandbox optional boolean; accessToken from the Square developer dashboard).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, sandbox } = credentials || {};
  if (!accessToken) {
    throw new Error('square: credentials are required (accessToken)');
  }
  const base = sandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
  return { accessToken, base };
}

function squareError(action, res, data) {
  const first = data && data.errors && data.errors[0];
  return new Error(`square: ${action} failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'square',
  name: 'List locations',
  write: false,
  description: 'Lists the locations of the Square account.',
  input: z.object({}),
  run: async (credentials) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/locations`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw squareError('list locations', res, data);
    const locations = (data.locations || []).map((l) => ({ id: l.id, name: l.name || null, status: l.status || null }));
    return { locations, count: locations.length };
  },
};
