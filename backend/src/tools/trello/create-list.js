// Trello — Create list. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey, token } (apiKey = Trello API key, token = Trello member token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey, token } = credentials || {};
  if (!apiKey || !token) {
    throw new Error('trello: credentials are required (apiKey, token)');
  }
  return { apiKey, token };
}

function trelloError(data) {
  return (data && data.message) || 'unknown error';
}

module.exports = {
  toolkit: 'trello',
  name: 'Create list',
  write: true,
  description: 'Creates a list on a Trello board.',
  input: z.object({
    boardId: z.string().min(1, 'A board ID is required'),
    name: z.string().min(1, 'A list name is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey, token } = getCredentials(credentials);
    const authQuery = `key=${apiKey}&token=${token}`;
    const res = await fetch(`https://api.trello.com/1/lists?${authQuery}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: input.name, idBoard: input.boardId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`trello: create list failed (${res.status}): ${trelloError(data)}`);
    }
    return { id: data.id, name: data.name, boardId: data.idBoard || null };
  },
};
