// Square — Refund payment. Self-contained: only uses Node's built-in global fetch + zod + Node built-ins — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, sandbox } (sandbox optional boolean; accessToken from the Square developer dashboard).
const { z } = require('zod');
const { randomUUID } = require('crypto');

function getCredentials(credentials) {
  const { accessToken, sandbox } = credentials || {};
  if (!accessToken) {
    throw new Error('square: credentials are required (accessToken)');
  }
  const base = sandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
  return { accessToken, base };
}

module.exports = {
  toolkit: 'square',
  name: 'Refund payment',
  write: true,
  description: 'Refunds a Square payment, in full or in part.',
  input: z.object({
    paymentId: z.string().min(1, 'A payment ID is required'),
    amountCents: z.number().int().positive('Amount must be a positive number of cents'),
    currency: z.string().default('USD'),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/refunds`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
      body: JSON.stringify({
        payment_id: input.paymentId,
        idempotency_key: randomUUID(),
        amount_money: {
          amount: input.amountCents,
          currency: input.currency,
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = data && data.errors && data.errors[0];
      throw new Error(`square: refund payment failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
    }
    const refund = data.refund || {};
    return {
      id: refund.id,
      status: refund.status,
      paymentId: refund.payment_id || input.paymentId,
    };
  },
};
