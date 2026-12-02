// Pipedrive — Create activity. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create activity',
  write: true,
  description: 'Creates an activity (call, meeting, task) in Pipedrive.',
  input: z.object({
    subject: z.string().min(1, 'A subject is required'),
    type: z.string().min(1).optional().default('task'),
    dueDate: z.string().optional(),
    dueTime: z.string().optional(),
    duration: z.string().optional(),
    dealId: z.number().int().optional(),
    personId: z.number().int().optional(),
    orgId: z.number().int().optional(),
    note: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.pipedrive.com/v1/activities?api_token=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: input.subject,
        type: input.type,
        ...(input.dueDate ? { due_date: input.dueDate } : {}),
        ...(input.dueTime ? { due_time: input.dueTime } : {}),
        ...(input.duration ? { duration: input.duration } : {}),
        ...(input.dealId ? { deal_id: input.dealId } : {}),
        ...(input.personId ? { person_id: input.personId } : {}),
        ...(input.orgId ? { org_id: input.orgId } : {}),
        ...(input.note ? { note: input.note } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`pipedrive: create activity failed (${res.status}): ${pdError(data)}`);
    }
    return { id: data.data.id, subject: data.data.subject || null };
  },
};
