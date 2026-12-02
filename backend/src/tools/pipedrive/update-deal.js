// Pipedrive — Update deal. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update deal',
  write: true,
  description: 'Updates a Pipedrive deal.',
  input: z.object({
    dealId: z.number().int().positive('A deal ID is required'),
    title: z.string().min(1).optional(),
    value: z.number().optional(),
    currency: z.string().optional(),
    status: z.enum(['open', 'won', 'lost', 'deleted']).optional(),
    stageId: z.number().int().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const body = {};
    if (input.title) body.title = input.title;
    if (input.value !== undefined) body.value = input.value;
    if (input.currency) body.currency = input.currency;
    if (input.status) body.status = input.status;
    if (input.stageId) body.stage_id = input.stageId;
    const res = await fetch(`https://api.pipedrive.com/v1/deals/${input.dealId}?api_token=${apiKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`pipedrive: update deal failed (${res.status}): ${pdError(data)}`);
    }
    return { id: data.data.id, title: data.data.title || null, status: data.data.status || null };
  },
};
