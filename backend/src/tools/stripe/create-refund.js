// Stripe — Create refund. Self-contained: only requires stripe + zod. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create refund',
  write: true,
  description: 'Refunds a Stripe payment intent or charge, in full or in part. Money movement.',
  input: z.object({
    paymentIntentId: z.string().optional(),
        chargeId: z.string().optional(),
        amount: z.number().int().min(1).optional(),
        reason: z.enum(['duplicate', 'fraudulent', 'requested_by_customer']).optional(),
  }),
  run: async (credentials, input) => {
    if (!input.paymentIntentId && !input.chargeId) {
      throw new Error('stripe: a paymentIntentId or chargeId is required to refund');
    }
    if (input.paymentIntentId && input.chargeId) {
      // Stripe docs: a refund specifies a Charge OR a PaymentIntent — not both.
      throw new Error('stripe: provide only one of paymentIntentId or chargeId to refund');
    }
    const stripe = getClient(credentials);
    const refund = await stripe.refunds.create({
      ...(input.paymentIntentId ? { payment_intent: input.paymentIntentId } : {}),
      ...(input.chargeId ? { charge: input.chargeId } : {}),
      ...(input.amount ? { amount: input.amount } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
    });
    return { id: refund.id, status: refund.status, amount: refund.amount };
  },
};
