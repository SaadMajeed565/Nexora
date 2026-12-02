// HubSpot — Delete deal. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Delete deal',
  write: true,
  description: 'Deletes (archives) a HubSpot deal.',
  input: z.object({
    dealId: z.string().min(1, 'An ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.hubapi.com/crm/v3/objects/deals/${input.dealId}`, {
      method: 'DELETE',
      headers: hubspotHeaders(apiKey),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: delete deal failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return { id: input.dealId, deleted: true };
  },
};
