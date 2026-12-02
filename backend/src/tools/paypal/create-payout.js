// PayPal — Create payout. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { clientId, clientSecret, sandbox } (sandbox optional boolean; clientId/clientSecret from the PayPal developer dashboard).
const { z } = require('zod');

function getCredentials(credentials) {
  const { clientId, clientSecret, sandbox } = credentials || {};
  if (!clientId || !clientSecret) {
    throw new Error('paypal: credentials are required (clientId, clientSecret)');
  }
  const base = sandbox ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  return { clientId, clientSecret, base };
}

async function getAccessToken({ clientId, clientSecret, base }) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(`${base}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.access_token) {
    throw new Error(`paypal: token request failed (${res.status}): ${(data && (data.error_description || data.error)) || 'unknown error'}`);
  }
  return data.access_token;
}

function apiError(action, res, data) {
  return new Error(`paypal: ${action} failed (${res.status}): ${(data && (data.message || data.name)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'paypal',
  name: 'Create payout',
  write: true,
  description: 'SENSITIVE money movement: sends a PayPal payout to a receiver email (Payouts API).',
  input: z.object({
    receiverEmail: z.string().email('A valid receiver email is required'),
        amount: z.string().min(1, 'An amount is required'),
        currency: z.string().optional().default('USD'),
        note: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const res = await fetch(`${creds.base}/v1/payments/payouts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender_batch_header: { sender_batch_id: `batch-${Date.now()}`, email_subject: 'You have a payout!' },
        items: [
          {
            recipient_type: 'EMAIL',
            receiver: input.receiverEmail,
            amount: { value: input.amount, currency: input.currency },
            ...(input.note ? { note: input.note } : {}),
          },
        ],
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw apiError('create payout', res, data);
    const header = (data.batch_header || {});
    return { payoutBatchId: header.payout_batch_id || null, status: header.batch_status || null };
  },
};
