// Webflow — Publish site. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Publish site',
  write: true,
  description: 'Publishes a Webflow site to its domains.',
  input: z.object({
    siteId: z.string().min(1, 'A site ID is required'),
        domains: z.array(z.string()).optional(),
  }),
  run: async (credentials, input) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`https://api.webflow.com/v2/sites/${encodeURIComponent(input.siteId)}/publish`, { method: 'POST', headers: { Authorization: `Bearer ${apiToken}`, accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ domains: input.domains || ['ALL_DOMAINS'] }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw webflowError('publish site', res, data);
    return { siteId: input.siteId, published: true, domains: (data && data.domains) || input.domains || [] };
  },
};
