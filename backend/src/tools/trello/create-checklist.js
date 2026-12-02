// Trello — Create checklist. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create checklist',
  write: true,
  description: 'Creates a checklist on a Trello card.',
  input: z.object({
    cardId: z.string().min(1, 'A card ID is required'),
    name: z.string().min(1, 'A checklist name is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey, token } = getCredentials(credentials);
    const authQuery = `key=${apiKey}&token=${token}`;
    const res = await fetch(`https://api.trello.com/1/checklists?${authQuery}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idCard: input.cardId, name: input.name }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`trello: create checklist failed (${res.status}): ${trelloError(data)}`);
    }
    return { id: data.id, name: data.name, cardId: data.idCard || null };
  },
};
