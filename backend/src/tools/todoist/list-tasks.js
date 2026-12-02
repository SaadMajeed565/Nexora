// Todoist — List tasks. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List tasks',
  write: false,
  description: 'Lists active Todoist tasks, optionally filtered to one project.',
  input: z.object({
    projectId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const query = input.projectId ? `?project_id=${encodeURIComponent(input.projectId)}` : '';
    const res = await fetch(`${BASE_URL}/tasks${query}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `todoist: list tasks failed (${res.status}): ${(data && (data.error || data.message)) || res.statusText || 'unknown error'}`
      );
    }
    // API v1 list endpoints wrap items in a `results` array (REST v2 returned a bare array).
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const tasks = rows.map((t) => ({
      id: t.id,
      content: t.content,
      projectId: t.project_id || null,
      due: t.due ? t.due.string || t.due.date || null : null,
      url: t.url || null,
    }));
    return { tasks, count: tasks.length };
  },
};
