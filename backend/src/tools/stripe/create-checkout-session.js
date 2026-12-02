// Stripe — Create checkout session. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create checkout session',
  write: true,
  description: 'Creates a Stripe Checkout session for a price.',
  input: z.object({
    priceId: z.string().min(1, 'A price ID is required'),
        quantity: z.number().int().min(1).optional().default(1),
        successUrl: z.string().url('A valid success URL is required'),
        cancelUrl: z.string().url().optional(),
        mode: z.enum(['payment', 'subscription', 'setup']).optional().default('payment'),
  }),
  run: async (credentials, input) => {
    const stripe = getClient(credentials);
    const session = await stripe.checkout.sessions.create({
      mode: input.mode,
      line_items: [{ price: input.priceId, quantity: input.quantity }],
      success_url: input.successUrl,
      ...(input.cancelUrl ? { cancel_url: input.cancelUrl } : {}),
    });
    return { id: session.id, url: session.url, status: session.status };
  },
};
