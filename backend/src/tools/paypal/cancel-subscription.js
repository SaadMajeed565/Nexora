// PayPal — Cancel subscription. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Cancel subscription',
  write: true,
  description: 'Cancels a PayPal subscription.',
  input: z.object({
    subscriptionId: z.string().min(1, 'A subscription ID is required'),
        reason: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const res = await fetch(`${creds.base}/v1/billing/subscriptions/${encodeURIComponent(input.subscriptionId)}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: input.reason || 'Cancelled via Nexora' }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw apiError('cancel subscription', res, data);
    }
    return { id: input.subscriptionId, cancelled: true };
  },
};
