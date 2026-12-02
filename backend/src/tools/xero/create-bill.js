// Xero — Create bill. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create bill',
  write: true,
  description: 'Creates a bill (accounts payable invoice, ACCPAY) in Xero for a contact.',
  input: z.object({
    contactId: z.string().min(1, 'A contact ID is required'),
        amount: z.number().positive('Amount must be positive'),
        description: z.string().min(1, 'A description is required'),
        accountCode: z.string().min(1, 'An account code is required (chart-of-accounts code for the line, e.g. 400)'),
  }),
  run: async (credentials, input) => {
    const { accessToken, tenantId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/Invoices`, { method: 'POST', headers: xeroHeaders(accessToken, tenantId), body: JSON.stringify({ Invoices: [{ Type: 'ACCPAY', Contact: { ContactID: input.contactId }, LineItems: [{ Description: input.description, Quantity: 1, UnitAmount: input.amount, AccountCode: input.accountCode }] }] }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw xeroError('create bill', res, data);
    const inv = (data.Invoices && data.Invoices[0]) || {};
    return { id: inv.InvoiceID, number: inv.InvoiceNumber || null, total: inv.Total != null ? inv.Total : null, status: inv.Status || null };
  },
};
