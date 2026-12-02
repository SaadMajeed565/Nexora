// Calendly — List invitees. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'calendly',
  name: 'List invitees',
  write: false,
  description: 'Lists the invitees of one scheduled Calendly event.',
  input: z.object({
    eventId: z.string().min(1, 'An event ID is required'),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const eventUri = input.eventId.startsWith('http')
      ? input.eventId
      : `${BASE_URL}/scheduled_events/${input.eventId}`;
    const params = new URLSearchParams({
      event: eventUri,
      count: String(input.limit),
    });
    const res = await fetch(`${BASE_URL}/event_invitees?${params}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `calendly: list invitees failed (${res.status}): ${(data && (data.message || data.title)) || 'unknown error'}`
      );
    }
    const invitees = (data.collection || []).map((i) => ({
      uri: i.uri,
      name: i.name || null,
      email: i.email || null,
      status: i.status || null,
    }));
    return { invitees, count: invitees.length };
  },
};
