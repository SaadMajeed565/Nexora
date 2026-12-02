// Xero — List payments. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, tenantId } (tenantId = Xero organisation ID, accessToken = OAuth2 access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, tenantId } = credentials || {};
  if (!accessToken || !tenantId) {
    throw new Error('xero: credentials are required (accessToken, tenantId)');
  }
  return { accessToken, tenantId, base: 'https://api.xero.com/api.xro/2.0' };
}

function xeroError(action, res, data) {
  return new Error(`xero: ${action} failed (${res.status}): ${(data && (data.Detail || data.Message || data.Title)) || 'unknown error'}`);
}

function xeroHeaders(accessToken, tenantId) {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Xero-tenant-id': tenantId,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

module.exports = {
  toolkit: 'xero',
  name: 'List payments',
  write: false,
  description: 'Lists payments recorded in Xero.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken, tenantId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/Payments?page=1`, { headers: xeroHeaders(accessToken, tenantId), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw xeroError('list payments', res, data);
    const payments = ((data && data.Payments) || []).slice(0, input.limit).map((p) => ({ id: p.PaymentID, amount: p.Amount != null ? p.Amount : null, status: p.Status || null, date: p.Date || null }));
    return { payments, count: payments.length };
  },
};
