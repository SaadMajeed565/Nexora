// Notion — Search databases. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Search databases',
  write: false,
  description: 'Searches Notion databases the integration can see.',
  input: z.object({
    query: z.string().optional().default(''),
    limit: z.number().int().min(1).max(100).optional().default(10),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.notion.com/v1/search', {
      method: 'POST',
      headers: notionHeaders(apiKey),
      body: JSON.stringify({ query: input.query, filter: { property: 'object', value: 'database' }, page_size: input.limit }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`notion: search databases failed (${res.status}): ${data.message || 'unknown error'}`);
    }
    const databases = (data.results || []).map((d) => ({ id: d.id, title: (d.title || []).map((t) => t.plain_text || '').join('') || 'Untitled', url: d.url || null }));
    return { databases, count: databases.length };
  },
};
