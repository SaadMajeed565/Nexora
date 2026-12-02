// Square — Create payment. Self-contained: only uses Node's built-in global fetch + zod + Node built-ins — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create payment',
  write: true,
  description: 'Charges a payment source (e.g. a card nonce) via Square Payments.',
  input: z.object({
    sourceId: z.string().min(1, 'A source ID is required'),
    amountCents: z.number().int().positive('Amount must be a positive number of cents'),
    currency: z.string().default('USD'),
    note: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
      body: JSON.stringify({
        source_id: input.sourceId,
        idempotency_key: randomUUID(),
        amount_money: {
          amount: input.amountCents,
          currency: input.currency,
        },
        ...(input.note ? { note: input.note } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = data && data.errors && data.errors[0];
      throw new Error(`square: create payment failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
    }
    const payment = data.payment || {};
    return {
      id: payment.id,
      status: payment.status,
      amountCents: payment.amount_money ? payment.amount_money.amount : null,
      currency: payment.amount_money ? payment.amount_money.currency : null,
      receiptUrl: payment.receipt_url || null,
    };
  },
};
