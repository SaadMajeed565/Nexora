// ClickUp — List tasks. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List tasks',
  write: false,
  description: 'Lists the tasks of one ClickUp list (first page).',
  input: z.object({
    listId: z.string().min(1, 'A list ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/list/${encodeURIComponent(input.listId)}/task?page=0`, {
      headers: { Authorization: apiToken },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `clickup: list tasks failed (${res.status}): ${(data && (data.err || data.error)) || 'unknown error'}`
      );
    }
    const tasks = (data.tasks || []).map((t) => ({
      id: t.id,
      name: t.name,
      status: t.status ? t.status.status : null,
    }));
    return { tasks, count: tasks.length };
  },
};
