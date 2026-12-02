// Stripe — Cancel subscription. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Cancel subscription',
  write: true,
  description: 'Cancels a Stripe subscription immediately.',
  input: z.object({
    subscriptionId: z.string().min(1, 'A subscription ID is required'),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const s = await stripe.subscriptions.cancel(input.subscriptionId);
    return { id: s.id, status: s.status };
  },
};
