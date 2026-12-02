// PayPal — Get order. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get order',
  write: false,
  description: 'Fetches a PayPal checkout order by ID.',
  input: z.object({
    orderId: z.string().min(1, 'An order ID is required'),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const res = await fetch(`${creds.base}/v2/checkout/orders/${encodeURIComponent(input.orderId)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`paypal: get order failed (${res.status}): ${(data && (data.message || data.name)) || 'unknown error'}`);
    }
    return {
      id: data.id,
      status: data.status,
      intent: data.intent || null,
      purchaseUnits: data.purchase_units || [],
      links: data.links || [],
    };
  },
};
