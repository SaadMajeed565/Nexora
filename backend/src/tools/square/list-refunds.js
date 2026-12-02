// Square — List refunds. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function squareError(action, res, data) {
  const first = data && data.errors && data.errors[0];
  return new Error(`square: ${action} failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'square',
  name: 'List refunds',
  write: false,
  description: 'Lists Square payment refunds.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/refunds?limit=${input.limit}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw squareError('list refunds', res, data);
    const refunds = (data.refunds || []).map((r) => ({ id: r.id, status: r.status || null, paymentId: r.payment_id || null, amountCents: r.amount_money ? r.amount_money.amount : null }));
    return { refunds, count: refunds.length };
  },
};
