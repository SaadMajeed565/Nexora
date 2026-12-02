// Pipedrive — Get activity. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get activity',
  write: false,
  description: 'Gets one Pipedrive activity by ID.',
  input: z.object({
    activityId: z.number().int().positive('An ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.pipedrive.com/v1/activities/${input.activityId}?api_token=${apiKey}`, {
      method: 'GET',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`pipedrive: get activity failed (${res.status}): ${pdError(data)}`);
    }
    const d = data.data || {};
    return { id: d.id, subject: d.subject || null, type: d.type || null, done: !!d.done, dueDate: d.due_date || null };
  },
};
