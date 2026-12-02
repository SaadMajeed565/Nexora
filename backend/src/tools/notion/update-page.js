// Notion — Update page. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update page',
  write: true,
  description: 'Updates a Notion page: sets properties and/or archives or unarchives it.',
  input: z.object({
    pageId: z.string().min(1, 'A page id is required'),
    properties: z.record(z.any()).optional(),
    archived: z.boolean().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const body = {};
    if (input.properties) body.properties = input.properties;
    if (input.archived !== undefined) body.archived = input.archived;
    const res = await fetch('https://api.notion.com/v1/pages/' + encodeURIComponent(input.pageId), {
      method: 'PATCH',
      headers: notionHeaders(apiKey),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`notion: update page failed (${res.status}): ${data.message || 'unknown error'}`);
    }
    return { id: data.id, url: data.url || null, archived: !!data.archived };
  },
};
