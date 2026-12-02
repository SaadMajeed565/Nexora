// HubSpot — Get ticket. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get ticket',
  write: false,
  description: 'Gets one HubSpot ticket by ID.',
  input: z.object({
    ticketId: z.string().min(1, 'An ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const props = ['subject', 'content', 'hs_pipeline', 'hs_pipeline_stage'].join(',');
    const res = await fetch(`https://api.hubapi.com/crm/v3/objects/tickets/${input.ticketId}?properties=${props}`, {
      method: 'GET',
      headers: hubspotHeaders(apiKey),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: get ticket failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return { id: data.id, properties: data.properties || {} };
  },
};
