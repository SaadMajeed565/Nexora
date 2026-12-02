// Monday — List items. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiToken } (apiToken = Monday.com API token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiToken } = credentials || {};
  if (!apiToken) {
    throw new Error('monday: credentials are required (apiToken)');
  }
  return { apiToken };
}

async function mondayQuery(apiToken, action, query, variables) {
  const res = await fetch('https://api.monday.com/v2', {
    method: 'POST',
    headers: {
      Authorization: apiToken,
      'API-Version': '2024-10',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `monday: ${action} failed (${res.status}): ${(data && (data.error_message || data.message)) || 'unknown error'}`
    );
  }
  if (data && data.errors && data.errors.length) {
    throw new Error(`monday: ${action} failed (${res.status}): ${data.errors[0].message || 'unknown error'}`);
  }
  return data.data;
}

module.exports = {
  toolkit: 'monday',
  name: 'List items',
  write: false,
  description: 'Lists the items of one Monday.com board.',
  input: z.object({
    boardId: z.string().min(1, 'A board ID is required'),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const data = await mondayQuery(
      apiToken,
      'list items',
      'query ($boardId: ID!, $limit: Int!) { boards(ids: [$boardId]) { items_page(limit: $limit) { items { id name } } } }',
      { boardId: input.boardId, limit: input.limit }
    );
    const board = (data.boards || [])[0];
    const items = board && board.items_page ? board.items_page.items || [] : [];
    return { items, count: items.length };
  },
};
