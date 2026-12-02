// Todoist — Add comment. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Add comment',
  write: true,
  description: 'Adds a comment to a Todoist task or project.',
  input: z.object({
    content: z.string().min(1, 'Comment content is required'),
    taskId: z.string().optional(),
    projectId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    if (!input.taskId && !input.projectId) {
      throw new Error('todoist: add comment requires a taskId or a projectId');
    }
    const res = await fetch(`${BASE_URL}/comments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: input.content,
        ...(input.taskId ? { task_id: input.taskId } : {}),
        ...(input.projectId ? { project_id: input.projectId } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`todoist: add comment failed (${res.status}): ${todoistError(data, res)}`);
    }
    return { id: data.id, content: data.content };
  },
};
