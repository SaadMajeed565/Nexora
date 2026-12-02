// Webflow — Update item. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiToken } (a Webflow API token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiToken } = credentials || {};
  if (!apiToken) {
    throw new Error('webflow: credentials are required (apiToken)');
  }
  return { apiToken };
}

function webflowError(action, res, data) {
  return new Error(`webflow: ${action} failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'webflow',
  name: 'Update item',
  write: true,
  description: 'Updates an item in a Webflow CMS collection.',
  input: z.object({
    collectionId: z.string().min(1, 'A collection ID is required'),
        itemId: z.string().min(1, 'An item ID is required'),
        fieldData: z.record(z.any()),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`https://api.webflow.com/v2/collections/${encodeURIComponent(input.collectionId)}/items/${encodeURIComponent(input.itemId)}`, { method: 'PATCH', headers: { Authorization: `Bearer ${apiToken}`, accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ fieldData: input.fieldData }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw webflowError('update item', res, data);
    return { id: data.id, fieldData: data.fieldData || {} };
  },
};
