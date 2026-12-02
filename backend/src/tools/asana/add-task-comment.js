// Asana — Add task comment. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Add task comment',
  write: true,
  description: 'Adds a comment (story) to an Asana task.',
  input: z.object({
    taskId: z.string().min(1, 'A task GID is required'),
    text: z.string().min(1, 'Comment text is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/tasks/${encodeURIComponent(input.taskId)}/stories`, {
      method: 'POST',
      headers: asanaHeaders(accessToken),
      body: JSON.stringify({ data: { text: input.text } }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`asana: add task comment failed (${res.status}): ${asanaError(data)}`);
    }
    const s = data.data || {};
    return { gid: s.gid, text: s.text || input.text };
  },
};
