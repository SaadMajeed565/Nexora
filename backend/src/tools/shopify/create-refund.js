// Shopify — Create refund. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create refund',
  write: true,
  description: 'Creates a refund for a Shopify order. Note: Shopify recommends first calling the refunds/calculate step (POST /orders/{order_id}/refunds/calculate.json) to generate accurate refund transactions, then passing those transactions to this tool.',
  input: z.object({
    orderId: z.string().min(1, 'An order ID is required'),
    refundLineItems: z.array(z.object({
      lineItemId: z.string().min(1, 'A line item ID is required'),
      quantity: z.number().int().min(1, 'A quantity of at least 1 is required'),
      restockType: z.enum(['no_restock', 'cancel', 'return']).optional(),
      locationId: z.string().optional(),
    })).optional(),
    transactions: z.array(z.object({
      parentId: z.string().min(1, 'A parent transaction ID is required'),
      amount: z.string().min(1, 'A transaction amount is required (e.g. "19.99")'),
      kind: z.enum(['refund', 'suggested_refund']).optional().default('refund'),
      gateway: z.string().optional(),
      currency: z.string().optional(),
    })).optional(),
    notify: z.boolean().optional(),
    note: z.string().optional(),
    shippingFullRefund: z.boolean().optional(),
    currency: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const refund = {
      ...(input.refundLineItems ? {
        refund_line_items: input.refundLineItems.map((li) => ({
          line_item_id: Number(li.lineItemId) || li.lineItemId,
          quantity: li.quantity,
          ...(li.restockType ? { restock_type: li.restockType } : {}),
          ...(li.locationId ? { location_id: Number(li.locationId) || li.locationId } : {}),
        })),
      } : {}),
      ...(input.transactions ? {
        transactions: input.transactions.map((t) => ({
          parent_id: Number(t.parentId) || t.parentId,
          amount: t.amount,
          kind: t.kind || 'refund',
          ...(t.gateway ? { gateway: t.gateway } : {}),
          ...(t.currency ? { currency: t.currency } : {}),
        })),
      } : {}),
      ...(input.notify !== undefined ? { notify: input.notify } : {}),
      ...(input.note ? { note: input.note } : {}),
      ...(input.shippingFullRefund !== undefined ? { shipping: { full_refund: input.shippingFullRefund } } : {}),
      ...(input.currency ? { currency: input.currency } : {}),
    };
    const res = await fetch(`${base}/orders/${encodeURIComponent(input.orderId)}/refunds.json`, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refund }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('create refund', res, data);
    const r = (data && data.refund) || {};
    return { id: r.id, orderId: r.order_id || input.orderId, note: r.note || null };
  },
};
