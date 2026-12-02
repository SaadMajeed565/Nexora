// Shopify — Update order. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update order',
  write: true,
  description: 'Updates a Shopify order (note, tags, email).',
  input: z.object({
    orderId: z.string().min(1, 'An order ID is required'),
        note: z.string().optional(),
        tags: z.string().optional(),
        email: z.string().email().optional(),
  }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const res = await fetch(`${base}/orders/${encodeURIComponent(input.orderId)}.json`, {
      method: 'PUT',
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ order: { id: Number(input.orderId) || input.orderId, ...(input.note ? { note: input.note } : {}), ...(input.tags ? { tags: input.tags } : {}), ...(input.email ? { email: input.email } : {}) } }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('update order', res, data);
    const o = data.order || {};
    return { id: o.id, name: o.name };
  },
};
