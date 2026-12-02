// Stripe — Create payment intent. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create payment intent',
  write: true,
  description: 'Creates a Stripe payment intent for an amount in the smallest currency unit.',
  input: z.object({
    amount: z.number().int().min(1, 'Amount (in the smallest currency unit, e.g. cents) must be at least 1'),
        currency: z.string().min(1).optional().default('usd'),
        customerId: z.string().optional(),
        description: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const pi = await stripe.paymentIntents.create({
      amount: input.amount,
      currency: input.currency,
      ...(input.customerId ? { customer: input.customerId } : {}),
      ...(input.description ? { description: input.description } : {}),
    });
    return { id: pi.id, status: pi.status, amount: pi.amount, currency: pi.currency, clientSecret: pi.client_secret || null };
  },
};
