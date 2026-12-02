// Todoist — Create task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiToken } (apiToken = Todoist API token).
const { z } = require('zod');

const BASE_URL = 'https://api.todoist.com/api/v1';

function getCredentials(credentials) {
  const { apiToken } = credentials || {};
  if (!apiToken) {
    throw new Error('todoist: credentials are required (apiToken)');
  }
  return { apiToken };
}

module.exports = {
  toolkit: 'todoist',
  name: 'Create task',
  write: true,
  description: 'Creates a Todoist task.',
  input: z.object({
    content: z.string().min(1, 'Task content is required'),
    projectId: z.string().optional(),
    dueString: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content: input.content,
        ...(input.projectId ? { project_id: input.projectId } : {}),
        ...(input.dueString ? { due_string: input.dueString } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `todoist: create task failed (${res.status}): ${(data && (data.error || data.message)) || res.statusText || 'unknown error'}`
      );
    }
    return {
      id: data.id,
      content: data.content,
      url: data.url || null,
    };
  },
};
