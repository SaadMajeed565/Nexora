// Square — List payments. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List payments',
  write: false,
  description: 'Lists recent Square payments.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/payments?limit=${input.limit}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Square-Version': '2024-06-04',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = data && data.errors && data.errors[0];
      throw new Error(`square: list payments failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
    }
    const payments = (data.payments || []).map((p) => ({
      id: p.id,
      status: p.status,
      amountCents: p.amount_money ? p.amount_money.amount : null,
      currency: p.amount_money ? p.amount_money.currency : null,
      createdAt: p.created_at || null,
    }));
    return { payments, count: payments.length };
  },
};
