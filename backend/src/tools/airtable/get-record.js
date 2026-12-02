// Airtable — Get record. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get record',
  write: false,
  description: 'Gets a single record from an Airtable table.',
  input: z.object({
    baseId: z.string().min(1, 'A base id is required'),
    table: z.string().min(1, 'A table name is required'),
    recordId: z.string().min(1, 'A record id is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.airtable.com/v0/${input.baseId}/${encodeURIComponent(input.table)}/${input.recordId}`, {
      method: 'GET',
      headers: airtableHeaders(apiKey),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`airtable: get record failed (${res.status}): ${airtableError(data)}`);
    }
    return { id: data.id, fields: data.fields || {}, createdTime: data.createdTime || null };
  },
};
