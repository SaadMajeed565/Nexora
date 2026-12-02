// Airtable — List bases. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a personal access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('airtable: credentials are required (apiKey)');
  }
  return { apiKey };
}

function airtableHeaders(apiKey) {
  return {
    Authorization: 'Bearer ' + apiKey,
    'Content-Type': 'application/json',
  };
}

function airtableError(data) {
  return (data && data.error && (data.error.message || data.error)) || 'unknown error';
}

module.exports = {
  toolkit: 'airtable',
  name: 'List bases',
  write: false,
  description: 'Lists the Airtable bases the token can access.',
  input: z.object({}),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.airtable.com/v0/meta/bases', {
      method: 'GET',
      headers: airtableHeaders(apiKey),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`airtable: list bases failed (${res.status}): ${airtableError(data)}`);
    }
    const bases = (data.bases || []).map((b) => ({ id: b.id, name: b.name || null, permissionLevel: b.permissionLevel || null }));
    return { bases, count: bases.length };
  },
};
