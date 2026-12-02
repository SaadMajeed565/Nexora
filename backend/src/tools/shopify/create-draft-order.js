// Shopify — Create draft order. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create draft order',
  write: true,
  description: 'Creates a Shopify draft order with one line item.',
  input: z.object({
    title: z.string().min(1, 'A line item title is required'),
        price: z.string().min(1, 'A line item price is required (e.g. "19.99")'),
        quantity: z.number().int().min(1).optional().default(1),
        email: z.string().email().optional(),
  }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const res = await fetch(`${base}/draft_orders.json`, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ draft_order: { line_items: [{ title: input.title, price: input.price, quantity: input.quantity }], ...(input.email ? { email: input.email } : {}) } }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('create draft order', res, data);
    const d = data.draft_order || {};
    return { id: d.id, name: d.name || null, totalPrice: d.total_price || null };
  },
};
