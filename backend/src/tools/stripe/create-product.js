// Stripe — Create product. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create product',
  write: true,
  description: 'Creates a product in the Stripe catalog.',
  input: z.object({
    name: z.string().min(1, 'A product name is required'),
        description: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const product = await stripe.products.create({
      name: input.name,
      ...(input.description ? { description: input.description } : {}),
    });
    return { id: product.id, name: product.name };
  },
};
