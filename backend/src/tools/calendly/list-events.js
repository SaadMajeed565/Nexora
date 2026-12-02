// Calendly — List events. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

async function getCurrentUser(apiToken) {
  const res = await fetch(`${BASE_URL}/users/me`, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`calendly: get current user failed (${res.status}): ${errorMessage(data)}`);
  }
  return data.resource;
}

module.exports = {
  toolkit: 'calendly',
  name: 'List events',
  write: false,
  description: 'Lists active scheduled Calendly events for the organization.',
  input: z.object({
    organizationUri: z.string().optional(),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    let organization = input.organizationUri;
    if (!organization) {
      const me = await getCurrentUser(apiToken);
      organization = me.organization;
    }
    const params = new URLSearchParams({
      organization,
      status: 'active',
      count: String(input.limit),
    });
    const res = await fetch(`${BASE_URL}/scheduled_events?${params}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`calendly: list events failed (${res.status}): ${errorMessage(data)}`);
    }
    const events = (data.collection || []).map((e) => ({
      uri: e.uri,
      name: e.name,
      status: e.status || null,
      startTime: e.start_time || null,
      endTime: e.end_time || null,
    }));
    return { events, count: events.length };
  },
};
