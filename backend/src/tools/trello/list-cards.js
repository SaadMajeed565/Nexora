// Trello — List cards. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List cards',
  write: false,
  description: 'Lists the cards in a Trello list.',
  input: z.object({
    listId: z.string().min(1, 'A list ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey, token } = getCredentials(credentials);
    const authQuery = `key=${apiKey}&token=${token}`;
    const res = await fetch(`https://api.trello.com/1/lists/${input.listId}/cards?${authQuery}`, {
      method: 'GET',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`trello: list cards failed (${res.status}): ${trelloError(data)}`);
    }
    const cards = (Array.isArray(data) ? data : []).map((c) => ({ id: c.id, name: c.name, url: c.shortUrl || c.url || null, listId: c.idList || null, closed: !!c.closed }));
    return { cards, count: cards.length };
  },
};
