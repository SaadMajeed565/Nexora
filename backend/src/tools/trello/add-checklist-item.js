// Trello — Add checklist item. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Add checklist item',
  write: true,
  description: 'Adds an item to a Trello checklist.',
  input: z.object({
    checklistId: z.string().min(1, 'A checklist ID is required'),
    name: z.string().min(1, 'An item name is required'),
    checked: z.boolean().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey, token } = getCredentials(credentials);
    const authQuery = `key=${apiKey}&token=${token}`;
    const res = await fetch(`https://api.trello.com/1/checklists/${input.checklistId}/checkItems?${authQuery}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: input.name,
        ...(input.checked !== undefined ? { checked: input.checked } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`trello: add checklist item failed (${res.status}): ${trelloError(data)}`);
    }
    return { id: data.id, name: data.name, state: data.state || null };
  },
};
