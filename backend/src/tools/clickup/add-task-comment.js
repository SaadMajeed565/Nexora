// ClickUp — Add task comment. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function clickupError(data) {
  return (data && (data.err || data.error)) || 'unknown error';
}

module.exports = {
  toolkit: 'clickup',
  name: 'Add task comment',
  write: true,
  description: 'Adds a comment to a ClickUp task.',
  input: z.object({
    taskId: z.string().min(1, 'A task ID is required'),
    text: z.string().min(1, 'Comment text is required'),
    notifyAll: z.boolean().optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/task/${encodeURIComponent(input.taskId)}/comment`, {
      method: 'POST',
      headers: { Authorization: apiToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        comment_text: input.text,
        ...(input.notifyAll !== undefined ? { notify_all: input.notifyAll } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`clickup: add task comment failed (${res.status}): ${clickupError(data)}`);
    }
    return { id: data.id || null, taskId: input.taskId };
  },
};
