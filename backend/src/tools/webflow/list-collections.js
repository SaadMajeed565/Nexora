// Webflow — List collections. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List collections',
  write: false,
  description: 'Lists CMS collections for a Webflow site.',
  input: z.object({
    siteId: z.string().min(1, 'A site ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`https://api.webflow.com/v2/sites/${encodeURIComponent(input.siteId)}/collections`, {
      headers: {
        Authorization: `Bearer ${apiToken}`,
        accept: 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`webflow: list collections failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      collections: (data.collections || []).map((c) => ({
        id: c.id,
        displayName: c.displayName,
        slug: c.slug,
      })),
    };
  },
};
