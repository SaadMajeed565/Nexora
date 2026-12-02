// Shopify — Create fulfillment. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create fulfillment',
  write: true,
  description: 'Creates a fulfillment for one or more Shopify fulfillment orders (the current Fulfillment Orders flow). Omit lineItems for an entry to fulfill all of its line items.',
  input: z.object({
    fulfillmentOrders: z.array(z.object({
      fulfillmentOrderId: z.string().min(1, 'A fulfillment order ID is required'),
      lineItems: z.array(z.object({
        id: z.string().min(1, 'A fulfillment order line item ID is required'),
        quantity: z.number().int().min(1, 'A quantity of at least 1 is required'),
      })).optional(),
    })).min(1, 'At least one fulfillment order is required'),
    trackingNumber: z.string().optional(),
    trackingUrl: z.string().optional(),
    trackingCompany: z.string().optional(),
    notifyCustomer: z.boolean().optional(),
    message: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const trackingInfo = {
      ...(input.trackingNumber ? { number: input.trackingNumber } : {}),
      ...(input.trackingUrl ? { url: input.trackingUrl } : {}),
      ...(input.trackingCompany ? { company: input.trackingCompany } : {}),
    };
    const fulfillment = {
      line_items_by_fulfillment_order: input.fulfillmentOrders.map((fo) => ({
        fulfillment_order_id: Number(fo.fulfillmentOrderId) || fo.fulfillmentOrderId,
        ...(fo.lineItems ? {
          fulfillment_order_line_items: fo.lineItems.map((li) => ({
            id: Number(li.id) || li.id,
            quantity: li.quantity,
          })),
        } : {}),
      })),
      ...(Object.keys(trackingInfo).length ? { tracking_info: trackingInfo } : {}),
      ...(input.notifyCustomer !== undefined ? { notify_customer: input.notifyCustomer } : {}),
      ...(input.message ? { message: input.message } : {}),
    };
    const res = await fetch(`${base}/fulfillments.json`, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fulfillment }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('create fulfillment', res, data);
    const f = (data && data.fulfillment) || {};
    return { id: f.id, orderId: f.order_id || null, status: f.status || null, trackingNumber: f.tracking_number || null };
  },
};
