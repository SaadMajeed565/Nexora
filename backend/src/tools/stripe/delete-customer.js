// Stripe — Delete customer. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Delete customer',
  write: true,
  description: 'Deletes a Stripe customer.',
  input: z.object({
    customerId: z.string().min(1, 'A customer ID is required'),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const c = await stripe.customers.del(input.customerId);
    return { id: c.id, deleted: !!c.deleted };
  },
};
