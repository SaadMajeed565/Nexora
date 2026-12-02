// Todoist — Update task. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update task',
  write: true,
  description: 'Updates a Todoist task.',
  input: z.object({
    taskId: z.string().min(1, 'A task ID is required'),
    content: z.string().min(1).optional(),
    dueString: z.string().optional(),
    priority: z.number().int().min(1).max(4).optional(),
    labels: z.array(z.string()).optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const body = {};
    if (input.content) body.content = input.content;
    if (input.dueString) body.due_string = input.dueString;
    if (input.priority) body.priority = input.priority;
    if (input.labels) body.labels = input.labels;
    const res = await fetch(`${BASE_URL}/tasks/${encodeURIComponent(input.taskId)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`todoist: update task failed (${res.status}): ${todoistError(data, res)}`);
    }
    return mapTask(data);
  },
};
