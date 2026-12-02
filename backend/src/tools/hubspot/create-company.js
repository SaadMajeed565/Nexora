// HubSpot — Create company. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create company',
  write: true,
  description: 'Creates a company in HubSpot.',
  input: z.object({
    name: z.string().min(1, 'A company name is required'),
    domain: z.string().optional(),
    industry: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.hubapi.com/crm/v3/objects/companies', {
      method: 'POST',
      headers: hubspotHeaders(apiKey),
      body: JSON.stringify({
        properties: {
          name: input.name,
          ...(input.domain ? { domain: input.domain } : {}),
          ...(input.industry ? { industry: input.industry } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: create company failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return { id: data.id, name: data.properties ? data.properties.name || null : null };
  },
};
