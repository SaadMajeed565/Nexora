// Stripe — Get payment intent. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get payment intent',
  write: false,
  description: 'Fetches a Stripe payment intent by ID.',
  input: z.object({
    paymentIntentId: z.string().min(1, 'A payment intent ID is required'),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const pi = await stripe.paymentIntents.retrieve(input.paymentIntentId);
    return { id: pi.id, status: pi.status, amount: pi.amount, currency: pi.currency };
  },
};
