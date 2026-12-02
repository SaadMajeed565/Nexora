// Square — Get payment. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, sandbox } (sandbox optional boolean; accessToken from the Square developer dashboard).
const { z } = require('zod');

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
  name: 'Get payment',
  write: false,
  description: 'Fetches a Square payment by ID.',
  input: z.object({
    paymentId: z.string().min(1, 'A payment ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/payments/${encodeURIComponent(input.paymentId)}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Square-Version': '2024-06-04',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = data && data.errors && data.errors[0];
      throw new Error(`square: get payment failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
    }
    const payment = data.payment || {};
    return {
      id: payment.id,
      status: payment.status,
      amountCents: payment.amount_money ? payment.amount_money.amount : null,
      currency: payment.amount_money ? payment.amount_money.currency : null,
      sourceType: payment.source_type || null,
      createdAt: payment.created_at || null,
      receiptUrl: payment.receipt_url || null,
    };
  },
};
