// Asana — Search tasks. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function asanaHeaders(accessToken) {
  return {
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json',
  };
}

function asanaError(data) {
  return (data && data.errors && data.errors[0] && data.errors[0].message) || 'unknown error';
}

module.exports = {
  toolkit: 'asana',
  name: 'Search tasks',
  write: false,
  description: 'Searches tasks in an Asana workspace by text.',
  input: z.object({
    workspaceId: z.string().min(1, 'A workspace GID is required'),
    text: z.string().min(1, 'Search text is required'),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const params = new URLSearchParams({ text: input.text, limit: String(input.limit), opt_fields: 'name,completed,due_on' });
    const res = await fetch(`${BASE_URL}/workspaces/${encodeURIComponent(input.workspaceId)}/tasks/search?${params}`, {
      headers: asanaHeaders(accessToken),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`asana: search tasks failed (${res.status}): ${asanaError(data)}`);
    }
    const tasks = (data.data || []).map((t) => ({ gid: t.gid, name: t.name, completed: !!t.completed, dueOn: t.due_on || null }));
    return { tasks, count: tasks.length };
  },
};
