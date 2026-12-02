// HubSpot — Update company. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update company',
  write: true,
  description: 'Updates properties of a HubSpot company.',
  input: z.object({
    companyId: z.string().min(1, 'An ID is required'),
    properties: z.record(z.any()).refine((r) => Object.keys(r).length > 0, 'At least one property is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.hubapi.com/crm/v3/objects/companies/${input.companyId}`, {
      method: 'PATCH',
      headers: hubspotHeaders(apiKey),
      body: JSON.stringify({ properties: input.properties }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: update company failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return { id: data.id, properties: data.properties || {} };
  },
};
