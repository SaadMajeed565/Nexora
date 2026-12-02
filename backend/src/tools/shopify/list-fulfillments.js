// Shopify — List fulfillments. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List fulfillments',
  write: false,
  description: 'Lists fulfillments for a Shopify fulfillment order (GET /fulfillment_orders/{fulfillment_order_id}/fulfillments.json) when fulfillmentOrderId is given, otherwise for an order (GET /orders/{order_id}/fulfillments.json) when orderId is given. Both routes are documented on the Fulfillment resource.',
  input: z.object({
    fulfillmentOrderId: z.string().min(1).optional(),
    orderId: z.string().min(1).optional(),
  }).refine((d) => !!(d.fulfillmentOrderId || d.orderId), { message: 'A fulfillment order ID or an order ID is required' }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const url = input.fulfillmentOrderId
      ? `${base}/fulfillment_orders/${encodeURIComponent(input.fulfillmentOrderId)}/fulfillments.json`
      : `${base}/orders/${encodeURIComponent(input.orderId)}/fulfillments.json`;
    const res = await fetch(url, {
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('list fulfillments', res, data);
    const fulfillments = ((data && data.fulfillments) || []).map((f) => ({ id: f.id, orderId: f.order_id || null, status: f.status || null, trackingNumber: f.tracking_number || null }));
    return { fulfillments, count: fulfillments.length };
  },
};
