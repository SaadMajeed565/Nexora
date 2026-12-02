// PayPal — List transactions. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List transactions',
  write: false,
  description: 'Lists PayPal transactions in a date range (Transactions Search API).',
  input: z.object({
    startDate: z.string().min(1, 'A start date (ISO 8601) is required'),
        endDate: z.string().min(1, 'An end date (ISO 8601) is required'),
        limit: z.number().int().min(1).max(500).optional().default(100),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const token = await getAccessToken(creds);
    const params = new URLSearchParams({ start_date: input.startDate, end_date: input.endDate, page_size: String(input.limit), fields: 'all' });
    const res = await fetch(`${creds.base}/v1/reporting/transactions?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw apiError('list transactions', res, data);
    const transactions = (data.transaction_details || []).map((t) => {
      const info = t.transaction_info || {};
      return {
        id: info.transaction_id || null,
        status: info.transaction_status || null,
        amount: info.transaction_amount ? info.transaction_amount.value : null,
        currency: info.transaction_amount ? info.transaction_amount.currency_code : null,
        date: info.transaction_initiation_date || null,
      };
    });
    return { transactions, count: transactions.length };
  },
};
