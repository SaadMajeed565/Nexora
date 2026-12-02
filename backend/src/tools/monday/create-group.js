// Monday — Create group. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create group',
  write: true,
  description: 'Creates a group on a Monday.com board.',
  input: z.object({
    boardId: z.string().min(1, 'A board ID is required'),
    name: z.string().min(1, 'A group name is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const data = await mondayQuery(
      apiToken,
      'create group',
      'mutation ($boardId: ID!, $groupName: String!) { create_group(board_id: $boardId, group_name: $groupName) { id } }',
      { boardId: input.boardId, groupName: input.name }
    );
    return { id: data.create_group.id, boardId: input.boardId };
  },
};
