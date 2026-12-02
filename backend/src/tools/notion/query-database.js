// Notion — Query database. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Query database',
  write: false,
  description: 'Queries a Notion database and returns its rows (pages).',
  input: z.object({
    databaseId: z.string().min(1, 'A database id is required'),
    limit: z.number().int().min(1).max(100).optional().default(20),
    filter: z.record(z.any()).optional(),
    sorts: z.array(z.record(z.any())).optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const body = { page_size: input.limit };
    if (input.filter) body.filter = input.filter;
    if (input.sorts) body.sorts = input.sorts;
    const res = await fetch('https://api.notion.com/v1/databases/' + encodeURIComponent(input.databaseId) + '/query', {
      method: 'POST',
      headers: notionHeaders(apiKey),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`notion: query database failed (${res.status}): ${data.message || 'unknown error'}`);
    }
    const rows = (data.results || []).map((p) => ({ id: p.id, url: p.url || null, lastEditedTime: p.last_edited_time || null, properties: p.properties || {} }));
    return { rows, count: rows.length, hasMore: !!data.has_more };
  },
};
