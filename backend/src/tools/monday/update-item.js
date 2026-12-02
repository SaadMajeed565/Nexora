// Monday — Update item. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
      Authorization: 'Bearer ' + apiToken,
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
  name: 'Update item',
  write: true,
  description: 'Updates column values of a Monday.com item.',
  input: z.object({
    boardId: z.string().min(1, 'A board ID is required'),
    itemId: z.string().min(1, 'An item ID is required'),
    columnValues: z.record(z.any()).refine((r) => Object.keys(r).length > 0, 'At least one column value is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const data = await mondayQuery(
      apiToken,
      'update item',
      'mutation ($boardId: ID!, $itemId: ID!, $columnValues: JSON!) { change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $columnValues) { id name } }',
      { boardId: input.boardId, itemId: input.itemId, columnValues: JSON.stringify(input.columnValues) }
    );
    return { id: data.change_multiple_column_values.id, name: data.change_multiple_column_values.name || null };
  },
};
