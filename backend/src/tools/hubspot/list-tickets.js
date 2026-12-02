// HubSpot — List tickets. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List tickets',
  write: false,
  description: 'Lists HubSpot tickets.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional().default(10),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const props = ['subject', 'content', 'hs_pipeline', 'hs_pipeline_stage'].join(',');
    const res = await fetch(`https://api.hubapi.com/crm/v3/objects/tickets?limit=${input.limit}&properties=${props}`, {
      method: 'GET',
      headers: hubspotHeaders(apiKey),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: list tickets failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    const items = (data.results || []).map((o) => ({ id: o.id, properties: o.properties || {} }));
    return { tickets: items, count: items.length };
  },
};
