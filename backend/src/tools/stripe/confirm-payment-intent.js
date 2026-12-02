// Stripe — Confirm payment intent. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Confirm payment intent',
  write: true,
  description: 'Confirms a Stripe payment intent, optionally with a payment method.',
  input: z.object({
    paymentIntentId: z.string().min(1, 'A payment intent ID is required'),
        paymentMethodId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const pi = await stripe.paymentIntents.confirm(input.paymentIntentId, {
      ...(input.paymentMethodId ? { payment_method: input.paymentMethodId } : {}),
    });
    return { id: pi.id, status: pi.status };
  },
};
