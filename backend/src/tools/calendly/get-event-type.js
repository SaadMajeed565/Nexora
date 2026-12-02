// Calendly — Get event type. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiToken } (apiToken = Calendly personal access token).
const { z } = require('zod');

const BASE_URL = 'https://api.calendly.com';

function getCredentials(credentials) {
  const { apiToken } = credentials || {};
  if (!apiToken) {
    throw new Error('calendly: credentials are required (apiToken)');
  }
  return { apiToken };
}

function errorMessage(data) {
  return (data && (data.message || data.title)) || 'unknown error';
}

module.exports = {
  toolkit: 'calendly',
  name: 'Get event type',
  write: false,
  description: 'Fetches one Calendly event type by ID or URI.',
  input: z.object({
    eventTypeId: z.string().min(1, 'An event type ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const uri = input.eventTypeId.startsWith('http') ? input.eventTypeId : `${BASE_URL}/event_types/${input.eventTypeId}`;
    const res = await fetch(uri, { headers: { Authorization: `Bearer ${apiToken}` } });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`calendly: get event type failed (${res.status}): ${errorMessage(data)}`);
    const e = data.resource || {};
    return { uri: e.uri, name: e.name || null, slug: e.slug || null, duration: e.duration || null, active: !!e.active };
  },
};
