// Square — Create catalog item. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create catalog item',
  write: true,
  description: 'Creates an item in the Square catalog.',
  input: z.object({
    name: z.string().min(1, 'An item name is required'),
        description: z.string().optional(),
        variationName: z.string().optional().default('Regular'),
        amountCents: z.number().int().min(0).optional(),
        currency: z.string().optional().default('USD'),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/catalog/object`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
      body: JSON.stringify({ idempotency_key: randomUUID(), object: { type: 'ITEM', id: '#item1', item_data: { name: input.name, ...(input.description ? { description: input.description } : {}), variations: [{ type: 'ITEM_VARIATION', id: '#item1-variation', item_variation_data: { item_id: '#item1', name: input.variationName, pricing_type: input.amountCents != null ? 'FIXED_PRICING' : 'VARIABLE_PRICING', ...(input.amountCents != null ? { price_money: { amount: input.amountCents, currency: input.currency } } : {}) } }] } } }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw squareError('create catalog item', res, data);
    const obj = data.catalog_object || {};
    return { id: obj.id, type: obj.type };
  },
};
