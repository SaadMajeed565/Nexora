// Trello — Move card. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Move card',
  write: true,
  description: 'Moves a Trello card to another list (and optionally another board).',
  input: z.object({
    cardId: z.string().min(1, 'A card ID is required'),
    listId: z.string().min(1, 'A target list ID is required'),
    boardId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey, token } = getCredentials(credentials);
    const authQuery = `key=${apiKey}&token=${token}`;
    const res = await fetch(`https://api.trello.com/1/cards/${input.cardId}?${authQuery}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idList: input.listId,
        ...(input.boardId ? { idBoard: input.boardId } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`trello: move card failed (${res.status}): ${trelloError(data)}`);
    }
    return { id: data.id, name: data.name, listId: data.idList || null };
  },
};
