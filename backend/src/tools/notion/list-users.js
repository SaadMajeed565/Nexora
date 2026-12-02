// Notion — List users. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (an internal integration token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('notion: credentials are required (apiKey)');
  }
  return { apiKey };
}

function notionHeaders(apiKey) {
  return {
    Authorization: 'Bearer ' + apiKey,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };
}

module.exports = {
  toolkit: 'notion',
  name: 'List users',
  write: false,
  description: 'Lists the users in the Notion workspace the integration can see.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.notion.com/v1/users?page_size=' + input.limit, {
      method: 'GET',
      headers: notionHeaders(apiKey),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`notion: list users failed (${res.status}): ${data.message || 'unknown error'}`);
    }
    const users = (data.results || []).map((u) => ({ id: u.id, name: u.name || null, type: u.type || null }));
    return { users, count: users.length };
  },
};
