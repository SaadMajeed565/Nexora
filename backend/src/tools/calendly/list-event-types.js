// Calendly — List event types. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List event types',
  write: false,
  description: 'Lists the active Calendly event types of the current user.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const me = await getCurrentUser(apiToken);
    const params = new URLSearchParams({
      user: me.uri,
      active: 'true',
      count: String(input.limit),
    });
    const res = await fetch(`${BASE_URL}/event_types?${params}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`calendly: list event types failed (${res.status}): ${errorMessage(data)}`);
    }
    const eventTypes = (data.collection || []).map((e) => ({
      uri: e.uri,
      name: e.name,
      slug: e.slug || null,
      duration: e.duration || null,
      active: e.active,
    }));
    return { eventTypes, count: eventTypes.length };
  },
};
