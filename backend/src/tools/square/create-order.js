// Square — Create order. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, sandbox } (sandbox optional boolean; accessToken from the Square developer dashboard).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, sandbox } = credentials || {};
  if (!accessToken) {
    throw new Error('square: credentials are required (accessToken)');
  }
  const base = sandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
  return { accessToken, base };
}

function squareError(action, res, data) {
  const first = data && data.errors && data.errors[0];
  return new Error(`square: ${action} failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
}
const { randomUUID } = require('crypto');

module.exports = {
  toolkit: 'square',
  name: 'Create order',
  write: true,
  description: 'Creates a Square order with one catalog-free line item.',
  input: z.object({
    locationId: z.string().min(1, 'A location ID is required'),
        itemName: z.string().min(1, 'A line item name is required'),
        amountCents: z.number().int().positive('Amount must be a positive number of cents'),
        currency: z.string().optional().default('USD'),
        quantity: z.number().int().min(1).optional().default(1),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
      body: JSON.stringify({ idempotency_key: randomUUID(), order: { location_id: input.locationId, line_items: [{ name: input.itemName, quantity: String(input.quantity), base_price_money: { amount: input.amountCents, currency: input.currency } }] } }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw squareError('create order', res, data);
    const o = data.order || {};
    return { id: o.id, state: o.state || null, totalCents: o.total_money ? o.total_money.amount : null };
  },
};
