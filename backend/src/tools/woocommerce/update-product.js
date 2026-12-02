// WooCommerce — Update product. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { siteUrl, consumerKey, consumerSecret } (siteUrl is the store site URL, consumerKey and consumerSecret are the WooCommerce REST API keys).
const { z } = require('zod');

function getCredentials(credentials) {
  const { siteUrl, consumerKey, consumerSecret } = credentials || {};
  if (!siteUrl || !consumerKey || !consumerSecret) {
    throw new Error('woocommerce: credentials are required (siteUrl, consumerKey, consumerSecret)');
  }
  return { siteUrl, consumerKey, consumerSecret };
}

function wooBase({ siteUrl }) {
  return siteUrl.replace(/\/+$/, '') + '/wp-json/wc/v3';
}

function wooAuth({ consumerKey, consumerSecret }) {
  return `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64')}`;
}

function wooError(action, res, data) {
  return new Error(`woocommerce: ${action} failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'woocommerce',
  name: 'Update product',
  write: true,
  description: 'Updates a WooCommerce product (name, price, description, status).',
  input: z.object({
    productId: z.number().int().positive('A product ID is required'),
        name: z.string().optional(),
        price: z.string().optional(),
        description: z.string().optional(),
        status: z.enum(['publish', 'draft', 'pending', 'private']).optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const base = wooBase(creds);
    const res = await fetch(`${base}/products/${input.productId}`, { method: 'PUT', headers: { Authorization: wooAuth(creds), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(input.name ? { name: input.name } : {}), ...(input.price ? { regular_price: input.price } : {}), ...(input.description ? { description: input.description } : {}), ...(input.status ? { status: input.status } : {}) }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw wooError('update product', res, data);
    return { id: data.id, name: data.name, status: data.status || null };
  },
};
