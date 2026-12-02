// Webflow — List items. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'webflow',
  name: 'List items',
  write: false,
  description: 'Lists items in a Webflow CMS collection.',
  input: z.object({
    collectionId: z.string().min(1, 'A collection ID is required'),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(
      `https://api.webflow.com/v2/collections/${encodeURIComponent(input.collectionId)}/items?limit=${input.limit}`,
      {
        headers: {
          Authorization: `Bearer ${apiToken}`,
          accept: 'application/json',
        },
      }
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`webflow: list items failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      items: (data.items || []).map((item) => ({
        id: item.id,
        fieldData: item.fieldData || {},
      })),
    };
  },
};
