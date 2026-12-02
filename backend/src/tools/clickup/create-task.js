// ClickUp — Create task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiToken } (apiToken = ClickUp personal API token).
const { z } = require('zod');

const BASE_URL = 'https://api.clickup.com/api/v2';

function getCredentials(credentials) {
  const { apiToken } = credentials || {};
  if (!apiToken) {
    throw new Error('clickup: credentials are required (apiToken)');
  }
  return { apiToken };
}

module.exports = {
  toolkit: 'clickup',
  name: 'Create task',
  write: true,
  description: 'Creates a task in a ClickUp list.',
  input: z.object({
    listId: z.string().min(1, 'A list ID is required'),
    name: z.string().min(1, 'A task name is required'),
    description: z.string().optional(),
    priority: z.number().int().min(1).max(4).optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/list/${encodeURIComponent(input.listId)}/task`, {
      method: 'POST',
      headers: {
        Authorization: apiToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `clickup: create task failed (${res.status}): ${(data && (data.err || data.error)) || 'unknown error'}`
      );
    }
    return {
      id: data.id,
      name: data.name,
      url: data.url || null,
    };
  },
};
