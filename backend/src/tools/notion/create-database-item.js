// Notion — Create database item. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create database item',
  write: true,
  description: 'Creates a new item (page) in a Notion database with the given properties.',
  input: z.object({
    databaseId: z.string().min(1, 'A database id is required'),
    properties: z.record(z.any()).refine((r) => Object.keys(r).length > 0, 'At least one property is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: notionHeaders(apiKey),
      body: JSON.stringify({ parent: { database_id: input.databaseId }, properties: input.properties }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`notion: create database item failed (${res.status}): ${data.message || 'unknown error'}`);
    }
    return { id: data.id, url: data.url || null };
  },
};
