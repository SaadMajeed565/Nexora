// PayPal — Create order. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  const res = await fetch(`${base}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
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

module.exports = {
  toolkit: 'paypal',
  name: 'Create order',
  write: true,
  description: 'Creates a PayPal checkout order with intent CAPTURE.',
  input: z.object({
    amount: z.string().min(1, 'An amount is required'),
    currency: z.string().default('USD'),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const res = await fetch(`${creds.base}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            amount: {
              currency_code: input.currency,
              value: input.amount,
            },
          },
        ],
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`paypal: create order failed (${res.status}): ${(data && (data.message || data.name)) || 'unknown error'}`);
    }
    return {
      id: data.id,
      status: data.status,
    };
  },
};
