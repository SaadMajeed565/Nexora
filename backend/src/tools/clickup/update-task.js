// ClickUp — Update task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update task',
  write: true,
  description: 'Updates a ClickUp task (name or status).',
  input: z.object({
    taskId: z.string().min(1, 'A task ID is required'),
    name: z.string().optional(),
    status: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/task/${encodeURIComponent(input.taskId)}`, {
      method: 'PUT',
      headers: {
        Authorization: apiToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `clickup: update task failed (${res.status}): ${(data && (data.err || data.error)) || 'unknown error'}`
      );
    }
    return {
      id: data.id,
      name: data.name,
      status: data.status ? data.status.status : null,
    };
  },
};
