// Monday — Create board. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create board',
  write: true,
  description: 'Creates a Monday.com board.',
  input: z.object({
    name: z.string().min(1, 'A board name is required'),
    boardKind: z.enum(['public', 'private', 'share']).optional().default('public'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const data = await mondayQuery(
      apiToken,
      'create board',
      'mutation ($boardName: String!, $boardKind: BoardKind!) { create_board(board_name: $boardName, board_kind: $boardKind) { id } }',
      { boardName: input.name, boardKind: input.boardKind }
    );
    return { id: data.create_board.id };
  },
};
