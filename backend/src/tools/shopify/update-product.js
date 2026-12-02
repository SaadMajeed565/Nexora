// Shopify — Update product. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update product',
  write: true,
  description: 'Updates a Shopify product (title, description, status).',
  input: z.object({
    productId: z.string().min(1, 'A product ID is required'),
        title: z.string().optional(),
        description: z.string().optional(),
        status: z.enum(['active', 'draft', 'archived']).optional(),
  }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const res = await fetch(`${base}/products/${encodeURIComponent(input.productId)}.json`, {
      method: 'PUT',
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: { id: Number(input.productId) || input.productId, ...(input.title ? { title: input.title } : {}), ...(input.description ? { body_html: input.description } : {}), ...(input.status ? { status: input.status } : {}) } }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('update product', res, data);
    return { id: data.product.id, title: data.product.title, status: data.product.status || null };
  },
};
