// Square — List orders. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'square',
  name: 'List orders',
  write: false,
  description: 'Searches Square orders at a location.',
  input: z.object({
    locationId: z.string().min(1, 'A location ID is required'),
        limit: z.number().int().min(1).max(1000).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/orders/search`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
      body: JSON.stringify({ location_ids: [input.locationId], limit: input.limit }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw squareError('list orders', res, data);
    const orders = (data.orders || []).map((o) => ({ id: o.id, state: o.state || null, totalCents: o.total_money ? o.total_money.amount : null, currency: o.total_money ? o.total_money.currency : null }));
    return { orders, count: orders.length };
  },
};
