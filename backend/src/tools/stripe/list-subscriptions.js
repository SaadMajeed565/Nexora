// Stripe — List subscriptions. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { secretKey } (a Stripe secret key).
const Stripe = require('stripe');
const { z } = require('zod');

function getClient(credentials) {
  const { secretKey } = credentials || {};
  if (!secretKey) {
    throw new Error('stripe: credentials are required (secretKey)');
  }
  return new Stripe(secretKey);
}

module.exports = {
  toolkit: 'stripe',
  name: 'List subscriptions',
  write: false,
  description: 'Lists Stripe subscriptions.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional().default(10),
        customerId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const res = await stripe.subscriptions.list({
      limit: input.limit,
      ...(input.customerId ? { customer: input.customerId } : {}),
    });
    const subscriptions = (res.data || []).map((s) => ({ id: s.id, status: s.status, customer: s.customer }));
    return { subscriptions, count: subscriptions.length };
  },
};
