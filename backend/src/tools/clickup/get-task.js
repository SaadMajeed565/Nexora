// ClickUp — Get task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get task',
  write: false,
  description: 'Gets one ClickUp task by ID.',
  input: z.object({
    taskId: z.string().min(1, 'A task ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/task/${encodeURIComponent(input.taskId)}`, {
      headers: { Authorization: apiToken },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`clickup: get task failed (${res.status}): ${clickupError(data)}`);
    }
    return { id: data.id, name: data.name, status: data.status ? data.status.status : null, url: data.url || null, description: data.description || null };
  },
};
