// Pipedrive — List activities. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (the Pipedrive API token, sent as api_token in the query string).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('pipedrive: credentials are required (apiKey)');
  }
  return { apiKey };
}

function pdError(data) {
  return (data && data.error) || 'unknown error';
}

module.exports = {
  toolkit: 'pipedrive',
  name: 'List activities',
  write: false,
  description: 'Lists Pipedrive activities.',
  input: z.object({
    limit: z.number().int().min(1).max(500).optional().default(20),
    start: z.number().int().min(0).optional().default(0),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.pipedrive.com/v1/activities?limit=${input.limit}&start=${input.start}&api_token=${apiKey}`, {
      method: 'GET',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`pipedrive: list activities failed (${res.status}): ${pdError(data)}`);
    }
    const items = (Array.isArray(data.data) ? data.data : []).map((d) => ({ id: d.id, subject: d.subject || null, type: d.type || null, done: !!d.done, dueDate: d.due_date || null }));
    return { activities: items, count: items.length };
  },
};
