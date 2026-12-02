// Asana — Update task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (accessToken = Asana personal access token).
const { z } = require('zod');

const BASE_URL = 'https://app.asana.com/api/1.0';

function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('asana: credentials are required (accessToken)');
  }
  return { accessToken };
}

module.exports = {
  toolkit: 'asana',
  name: 'Update task',
  write: true,
  description: 'Updates an Asana task (name, notes, or completed state).',
  input: z.object({
    taskId: z.string().min(1, 'A task ID is required'),
    name: z.string().optional(),
    completed: z.boolean().optional(),
    notes: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/tasks/${encodeURIComponent(input.taskId)}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.completed !== undefined ? { completed: input.completed } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const message =
        (data && data.errors && data.errors[0] && data.errors[0].message) || 'unknown error';
      throw new Error(`asana: update task failed (${res.status}): ${message}`);
    }
    const task = data.data || {};
    return {
      gid: task.gid,
      name: task.name,
      completed: task.completed || false,
    };
  },
};
