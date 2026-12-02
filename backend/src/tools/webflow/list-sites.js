// Webflow — List sites. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List sites',
  write: false,
  description: 'Lists Webflow sites accessible with the API token.',
  input: z.object({}),
  run: async (credentials) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch('https://api.webflow.com/v2/sites', {
      headers: {
        Authorization: `Bearer ${apiToken}`,
        accept: 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`webflow: list sites failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      sites: (data.sites || []).map((s) => ({
        id: s.id,
        displayName: s.displayName,
        shortName: s.shortName,
      })),
    };
  },
};
