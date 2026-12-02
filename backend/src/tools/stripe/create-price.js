// Stripe — Create price. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create price',
  write: true,
  description: 'Creates a price for a Stripe product.',
  input: z.object({
    productId: z.string().min(1, 'A product ID is required'),
        amount: z.number().int().min(1, 'Amount (in the smallest currency unit, e.g. cents) must be at least 1'),
        currency: z.string().min(1).optional().default('usd'),
        interval: z.enum(['month', 'year', 'week', 'day']).optional(),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const price = await stripe.prices.create({
      product: input.productId,
      unit_amount: input.amount,
      currency: input.currency,
      ...(input.interval ? { recurring: { interval: input.interval } } : {}),
    });
    return { id: price.id, unitAmount: price.unit_amount, currency: price.currency };
  },
};
