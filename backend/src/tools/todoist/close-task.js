// Todoist — Close task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Close task',
  write: true,
  description: 'Marks a Todoist task as completed.',
  input: z.object({
    taskId: z.string().min(1, 'A task ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/tasks/${encodeURIComponent(input.taskId)}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `todoist: close task failed (${res.status}): ${(data && (data.error || data.message)) || res.statusText || 'unknown error'}`
      );
    }
    return { closed: true, id: input.taskId };
  },
};
