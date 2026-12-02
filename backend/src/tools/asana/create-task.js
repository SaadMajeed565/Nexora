// Asana — Create task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create task',
  write: true,
  description: 'Creates a task in an Asana project.',
  input: z.object({
    projectId: z.string().min(1, 'A project ID is required'),
    name: z.string().min(1, 'A task name is required'),
    notes: z.string().optional(),
    dueOn: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: {
          name: input.name,
          projects: [input.projectId],
          ...(input.notes ? { notes: input.notes } : {}),
          ...(input.dueOn ? { due_on: input.dueOn } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const message =
        (data && data.errors && data.errors[0] && data.errors[0].message) || 'unknown error';
      throw new Error(`asana: create task failed (${res.status}): ${message}`);
    }
    const task = data.data || {};
    return {
      gid: task.gid,
      name: task.name,
      permalinkUrl: task.permalink_url || null,
    };
  },
};
