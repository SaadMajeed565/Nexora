// Calendly — Get event. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get event',
  write: false,
  description: 'Fetches one scheduled Calendly event by ID or URI.',
  input: z.object({
    eventId: z.string().min(1, 'An event ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const eventUri = input.eventId.startsWith('http') ? input.eventId : `${BASE_URL}/scheduled_events/${input.eventId}`;
    const res = await fetch(eventUri, { headers: { Authorization: `Bearer ${apiToken}` } });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`calendly: get event failed (${res.status}): ${errorMessage(data)}`);
    const e = data.resource || {};
    return { uri: e.uri, name: e.name || null, status: e.status || null, startTime: e.start_time || null, endTime: e.end_time || null, location: e.location || null };
  },
};
