// Notion — Get database. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get database',
  write: false,
  description: 'Gets a Notion database by ID.',
  input: z.object({
    databaseId: z.string().min(1, 'A database id is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.notion.com/v1/databases/' + encodeURIComponent(input.databaseId), {
      method: 'GET',
      headers: notionHeaders(apiKey),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`notion: get database failed (${res.status}): ${data.message || 'unknown error'}`);
    }
    const title = (data.title || []).map((t) => t.plain_text || '').join('');
    return { id: data.id, title, url: data.url || null, archived: !!data.archived };
  },
};
