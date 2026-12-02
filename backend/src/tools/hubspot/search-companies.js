// HubSpot — Search companies. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a private app token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('hubspot: credentials are required (apiKey)');
  }
  return { apiKey };
}

function hubspotHeaders(apiKey) {
  return {
    Authorization: 'Bearer ' + apiKey,
    'Content-Type': 'application/json',
  };
}

module.exports = {
  toolkit: 'hubspot',
  name: 'Search companies',
  write: false,
  description: 'Searches HubSpot companies by a query string.',
  input: z.object({
    query: z.string().min(1, 'A search query is required'),
    limit: z.number().int().min(1).max(100).optional().default(10),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.hubapi.com/crm/v3/objects/companies/search', {
      method: 'POST',
      headers: hubspotHeaders(apiKey),
      body: JSON.stringify({ query: input.query, limit: input.limit, properties: ['name', 'domain', 'industry'] }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: search companies failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    const items = (data.results || []).map((o) => ({ id: o.id, properties: o.properties || {} }));
    return { companies: items, total: data.total || 0, count: items.length };
  },
};
