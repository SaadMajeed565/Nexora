// Shopify — List draft orders. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List draft orders',
  write: false,
  description: 'Lists draft orders in a Shopify store.',
  input: z.object({
    limit: z.number().int().min(1).max(250).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const res = await fetch(`${base}/draft_orders.json?limit=${input.limit}`, {
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('list draft orders', res, data);
    const draftOrders = (data.draft_orders || []).map((d) => ({ id: d.id, name: d.name || null, totalPrice: d.total_price || null, status: d.status || null }));
    return { draftOrders, count: draftOrders.length };
  },
};
