// Stripe — Create invoice. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create invoice',
  write: true,
  description: 'Creates a draft Stripe invoice for a customer.',
  input: z.object({
    customerId: z.string().min(1, 'A customer ID is required'),
        description: z.string().optional(),
        autoAdvance: z.boolean().optional(),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const invoice = await stripe.invoices.create({
      customer: input.customerId,
      ...(input.description ? { description: input.description } : {}),
      ...(input.autoAdvance != null ? { auto_advance: input.autoAdvance } : {}),
    });
    return { id: invoice.id, status: invoice.status, number: invoice.number || null };
  },
};
