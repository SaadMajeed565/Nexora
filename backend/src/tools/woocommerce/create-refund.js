// WooCommerce — Create refund. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create refund',
  write: true,
  description: 'Creates a refund for a WooCommerce order.',
  input: z.object({
    orderId: z.number().int().positive('An order ID is required'),
    amount: z.string().min(1, 'A refund amount is required (as a string, e.g. "19.99")'),
    reason: z.string().optional(),
    apiRefund: z.boolean().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const base = wooBase(creds);
    const res = await fetch(`${base}/orders/${input.orderId}/refunds`, {
      method: 'POST',
      headers: { Authorization: wooAuth(creds), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: input.amount,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.apiRefund !== undefined ? { api_refund: input.apiRefund } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw wooError('create refund', res, data);
    return { id: data.id, amount: data.amount || input.amount, reason: data.reason || null };
  },
};
