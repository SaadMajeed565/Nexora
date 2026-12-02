// WooCommerce — List customers. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List customers',
  write: false,
  description: 'Lists customers of a WooCommerce store.',
  input: z.object({
    perPage: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const base = wooBase(creds);
    const res = await fetch(`${base}/customers?per_page=${input.perPage}`, { headers: { Authorization: wooAuth(creds), 'Content-Type': 'application/json' }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw wooError('list customers', res, data);
    const customers = (Array.isArray(data) ? data : []).map((c) => ({ id: c.id, email: c.email || null, firstName: c.first_name || null, lastName: c.last_name || null }));
    return { customers, count: customers.length };
  },
};
