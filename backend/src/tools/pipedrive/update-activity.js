// Pipedrive — Update activity. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update activity',
  write: true,
  description: 'Updates a Pipedrive activity, e.g. marking it done.',
  input: z.object({
    activityId: z.number().int().positive('An activity ID is required'),
    subject: z.string().min(1).optional(),
    done: z.boolean().optional(),
    dueDate: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const body = {};
    if (input.subject) body.subject = input.subject;
    if (input.done !== undefined) body.done = input.done;
    if (input.dueDate) body.due_date = input.dueDate;
    const res = await fetch(`https://api.pipedrive.com/v1/activities/${input.activityId}?api_token=${apiKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`pipedrive: update activity failed (${res.status}): ${pdError(data)}`);
    }
    return { id: data.data.id, subject: data.data.subject || null, done: !!data.data.done };
  },
};
