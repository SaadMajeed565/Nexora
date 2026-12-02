// Trello — Get card checklists. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get card checklists',
  write: false,
  description: 'Lists the checklists on a Trello card, with their items.',
  input: z.object({
    cardId: z.string().min(1, 'A card ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey, token } = getCredentials(credentials);
    const authQuery = `key=${apiKey}&token=${token}`;
    const res = await fetch(`https://api.trello.com/1/cards/${input.cardId}/checklists?${authQuery}`, {
      method: 'GET',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`trello: get card checklists failed (${res.status}): ${trelloError(data)}`);
    }
    const checklists = (Array.isArray(data) ? data : []).map((cl) => ({ id: cl.id, name: cl.name, items: (cl.checkItems || []).map((i) => ({ id: i.id, name: i.name, state: i.state || null })) }));
    return { checklists, count: checklists.length };
  },
};
