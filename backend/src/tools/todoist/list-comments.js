// Todoist — List comments. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function todoistError(data, res) {
  return (data && (data.error || data.message)) || res.statusText || 'unknown error';
}

function mapTask(t) {
  return {
    id: t.id,
    content: t.content,
    projectId: t.project_id || null,
    due: t.due ? t.due.string || t.due.date || null : null,
    url: t.url || null,
  };
}

module.exports = {
  toolkit: 'todoist',
  name: 'List comments',
  write: false,
  description: 'Lists comments on a Todoist task or project.',
  input: z.object({
    taskId: z.string().optional(),
    projectId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    if (!input.taskId && !input.projectId) {
      throw new Error('todoist: list comments requires a taskId or a projectId');
    }
    const query = input.taskId ? `?task_id=${encodeURIComponent(input.taskId)}` : `?project_id=${encodeURIComponent(input.projectId)}`;
    const res = await fetch(`${BASE_URL}/comments${query}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`todoist: list comments failed (${res.status}): ${todoistError(data, res)}`);
    }
    // API v1 list endpoints wrap items in a `results` array (REST v2 returned a bare array).
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const comments = rows.map((c) => ({ id: c.id, content: c.content, postedAt: c.posted_at || null }));
    return { comments, count: comments.length };
  },
};
