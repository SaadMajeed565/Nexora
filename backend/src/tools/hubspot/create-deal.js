// HubSpot — Create deal. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create deal',
  write: true,
  description: 'Creates a deal in HubSpot.',
  input: z.object({
    name: z.string().min(1, 'A deal name is required'),
    amount: z.number().optional(),
    pipeline: z.string().optional(),
    dealStage: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.hubapi.com/crm/v3/objects/deals', {
      method: 'POST',
      headers: hubspotHeaders(apiKey),
      body: JSON.stringify({
        properties: {
          dealname: input.name,
          ...(input.amount !== undefined ? { amount: String(input.amount) } : {}),
          ...(input.pipeline ? { pipeline: input.pipeline } : {}),
          ...(input.dealStage ? { dealstage: input.dealStage } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: create deal failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return { id: data.id, name: data.properties ? data.properties.dealname || null : null };
  },
};
