// Shopify — List locations. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { shop, accessToken } (shop is the store domain like 'mystore.myshopify.com', accessToken is the Admin API access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { shop, accessToken } = credentials || {};
  if (!shop || !accessToken) {
    throw new Error('shopify: credentials are required (shop, accessToken)');
  }
  return { shop, accessToken };
}

function shopifyError(action, res, data) {
  const msg = data && typeof data.errors === 'string' ? data.errors : JSON.stringify((data && data.errors) || 'unknown error');
  return new Error(`shopify: ${action} failed (${res.status}): ${msg}`);
}

module.exports = {
  toolkit: 'shopify',
  name: 'List locations',
  write: false,
  description: 'Lists the locations of a Shopify store (needed for inventory levels).',
  input: z.object({}),
  run: async (credentials) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const res = await fetch(`${base}/locations.json`, {
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('list locations', res, data);
    const locations = (data.locations || []).map((l) => ({ id: l.id, name: l.name, active: !!l.active }));
    return { locations, count: locations.length };
  },
};
