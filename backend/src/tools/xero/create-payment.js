// Xero — Create payment. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create payment',
  write: true,
  description: 'Records a payment against a Xero invoice. Money movement.',
  input: z.object({
    invoiceId: z.string().min(1, 'An invoice ID is required'),
        accountId: z.string().min(1, 'A bank account ID is required'),
        amount: z.number().positive('Amount must be positive'),
  }),
  run: async (credentials, input) => {
    const { accessToken, tenantId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/Payments`, { method: 'POST', headers: xeroHeaders(accessToken, tenantId), body: JSON.stringify({ Payments: [{ Invoice: { InvoiceID: input.invoiceId }, Account: { AccountID: input.accountId }, Amount: input.amount }] }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw xeroError('create payment', res, data);
    const p = (data.Payments && data.Payments[0]) || {};
    return { id: p.PaymentID, amount: p.Amount != null ? p.Amount : input.amount, status: p.Status || null };
  },
};
