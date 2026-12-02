// ClickUp — List task comments. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List task comments',
  write: false,
  description: 'Lists the comments on a ClickUp task.',
  input: z.object({
    taskId: z.string().min(1, 'A task ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/task/${encodeURIComponent(input.taskId)}/comment`, {
      headers: { Authorization: apiToken },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`clickup: list task comments failed (${res.status}): ${clickupError(data)}`);
    }
    const comments = (data.comments || []).map((c) => ({ id: c.id, text: c.comment_text || null, author: c.user ? c.user.username || null : null }));
    return { comments, count: comments.length };
  },
};
